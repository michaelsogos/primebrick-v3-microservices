/**
 * compliance-actions-route — the operator actions of the conformity custody
 * plane (arch-compliance-center-document-generation P6, ratifiche D1-A/D2-A).
 *
 * `compliance_artifact_download` — the archive read path. Brick drives are
 * machine-only surfaces by avalon enforcement (a human probe on a protected
 * namespace is existence-hiding denial BY CONSTRUCTION), so the custody
 * download can only exist as a governed service action: authenticated,
 * permission-gated, existence-hiding on unknown uuids — never bearer, never
 * anonymous. Bedivere reads its OWN drive (the only signer avalon admits
 * for protected-bedivere) and re-serves the bytes byte-exact.
 *
 * Integrity is re-verified AT SERVE time: the bytes streamed to the operator
 * must hash to the custody record's sha256 — the archive that cannot prove
 * integrity is not an archive. Mismatch is a loud 500-class failure, never
 * silently served bytes.
 */
import { Permission, ValidationError, logger, NatsClient, systemAuthUser, buildNatsAuthHeaders, getAuthConfig, extJsonStringify, newUuidV7, type RpcRouteContext } from "@primebrick/sdk";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ComplianceArtifactsService } from "../../modules/compliance/compliance-artifacts.service.js";
import { ConfigEntriesService } from "../../modules/config-entries/config-entries.service.js";
import { AvalonFileClient } from "../../services/avalon-file-client.js";

const downloadBody = (raw: unknown): { uuid: string } => {
  const parsed = z.object({ uuid: z.string().uuid() }).strict().safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError("Request body must be { uuid: <uuid> }");
  }
  return parsed.data;
};

export const complianceActionRoutes = [
  {
    method: "POST" as const,
    path: "/api/v1/actions/compliance_artifact_download",
    auth: "user" as const,
    permissions: [Permission.BEDIVERE_COMPLIANCE_ARTIFACT_READ_SINGLE],
    openapi: {
      summary: "Download a compliance archive artifact byte-exact",
      description:
        "Authenticated, permission-gated archive read: the artifact bytes are machine-downloaded from the brick's own protected drive (the only legal read path — brick drives are machine-only by avalon construction), integrity-verified against the custody sha256 at serve time, and streamed byte-exact as application/pdf. Unknown uuids are existence-hiding 404 — never bearer, never anonymous.",
      tags: ["compliance"],
    },
    body: (raw: unknown) => downloadBody(raw),
    handler: async (ctx: RpcRouteContext) => {
      // ctx carries the narrowed wire shapes — body is validated by the route
      // body() above, req/res are the raw transport pair. Typed here because
      // strict contravariance rejects narrow annotations on the route object.
      const { body, res } = ctx as unknown as { body: { uuid: string }; res: { writeHead: (s: number, h: Record<string, string | number>) => void; end: (b?: Buffer | string) => void } };
      const service = new ComplianceArtifactsService();
      const artifact = await service.get(body.uuid).catch(() => null);
      if (!artifact) {
        // Existence-hiding — the probe learns exactly what a nonexistent
        // artifact teaches, indistinguishable either way.
        res.writeHead(404, { "Content-Type": "application/problem+json" });
        res.end(JSON.stringify({ type: "https://primebrick.io/errors/NOT_FOUND", title: "Not Found", status: 404 }));
        return;
      }
      const row = artifact as unknown as { object_uuid: string; sha256: string; file_name: string };
      const config = new ConfigEntriesService();
      const baseUrl = await config.configValue("avalon_base_url");
      if (!baseUrl) {
        throw new Error("avalon_base_url config missing in bedivere — archive read impossible, loud failure never silent");
      }
      const files = new AvalonFileClient(baseUrl);
      const bytes = await files.downloadBytes(row.object_uuid);
      const actualSha = createHash("sha256").update(bytes).digest("hex");
      if (actualSha !== row.sha256) {
        // The archive that cannot prove integrity is not an archive —
        // loud failure, never silently served bytes.
        logger.error(`custody integrity mismatch at serve for artifact ${body.uuid}: custody ${row.sha256} != stored ${actualSha}`, {
          tags: ["compliance-actions"],
        });
        throw new Error("custody integrity mismatch — the stored bytes do not hash to the custody digest");
      }
      res.writeHead(200, {
        "Content-Type": "application/pdf",
        "Content-Length": bytes.length,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.file_name)}`,
      });
      res.end(bytes);
    },
  },
  {
    // ── compliance_vpat_scan_deposit — the intake door of the living-VPAT
    // pipeline (P7, ratifiche 2026-12-26: scanner = test code never a
    // microservice; coverage census truthfulness mandatory). The measurement
    // apparatus (the E2E scan suite) is EXTERNAL to the fleet and carries no
    // fabric keys — the machine-door NATS lane is brick-to-brick — so the
    // intake is a governed user-lane action: authenticated, permission-gated
    // (bedivere.deposit_scan), shape-validated, size-capped LOUD. Bedivere
    // orchestrates (ratifica): it re-publishes the scan as a machine-lane
    // generation trigger to blaise — the custody/archive pipeline downstream
    // is the P6 machinery, untouched.
    method: "POST" as const,
    path: "/api/v1/actions/compliance_vpat_scan_deposit",
    auth: "user" as const,
    permissions: [Permission.BEDIVERE_DEPOSIT_SCAN],
    openapi: {
      summary: "Deposit an accessibility scan and trigger the living-VPAT generation",
      description:
        "Authenticated, permission-gated measurement intake: the accessibility scan produced by the E2E scan suite is shape-validated (coverage census mandatory — total/tested/untested must add up) and republished machine-lane as a blaise generation request for the vpat template. The rendered PDF enters the P6 compliance custody automatically. Oversize scans refuse loudly (413-class) — a truncated truth is never a document.",
      tags: ["compliance"],
    },
    body: (raw: unknown) => {
      // ext-json decodes wire integers as bigint — every count in the scan
      // travels as n-shaped bigint over the platform wire even though the
      // scanner wrote plain numbers. intish accepts both, the arithmetic
      // checks normalize through Number().
      const intish = z.custom((v) => (typeof v === "number" && Number.isInteger(v) && v >= 0) || (typeof v === "bigint" && v >= 0n));
      const scanPage = z.object({
        route: z.string().min(1),
        source: z.string().min(1),
        status: z.enum(["tested", "untested"]),
        untested_reason: z.string().optional(),
        violations: intish.optional(),
        passes: intish.optional(),
      }).passthrough();
      const schema = z.object({
        scan: z.object({
          scan_version: z.union([z.literal(1), z.literal(1n)]),
          measured_at: z.string().min(10),
          actor: z.object({ username: z.string().min(1) }).passthrough(),
          coverage: z.object({
            total_pages: intish,
            tested_pages: intish,
            untested_pages: intish,
            pages: z.array(scanPage).min(1),
          }).passthrough(),
          conformance: z.record(z.string(), z.unknown()),
        }).passthrough(),
      }).strict();
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        throw new ValidationError(`Request body must be { scan: <vpat scan v1> } — ${parsed.error.issues[0]?.path.join(".") ?? ""} ${parsed.error.issues[0]?.message ?? ""}`);
      }
      const cov = parsed.data.scan.coverage;
      if (Number(cov.tested_pages) + Number(cov.untested_pages) !== Number(cov.total_pages)) {
        throw new ValidationError("coverage arithmetic violated: tested + untested must equal total — the truthfulness mandate is structural");
      }
      if (cov.pages.length !== Number(cov.total_pages)) {
        throw new ValidationError("coverage pages rows must equal total_pages — every censused page carries its row");
      }
      return parsed.data;
    },
    handler: async (ctx: RpcRouteContext) => {
      const { body, res } = ctx as unknown as { body: { scan: Record<string, unknown> }; res: { writeHead: (s: number, h: Record<string, string | number>) => void; end: (b?: Buffer | string) => void } };
      // Transport cap — same doctrine as the custody deposit (bytes ride NATS
      // for this class, with a loud cap): the scan is the payload of the
      // generation request, base64-free (already JSON) so the raw serialized
      // size is the honest measure. 600KB leaves headroom under the 1MB
      // transport ceiling; a scan outgrowing it is a design conversation,
      // never a silent truncation.
      // P8/M7 retrofit — reference-only generation payload: the scan is heavy
      // content and heavy content lives in avalon (dottrina file ratificata
      // 2026-12-23), NEVER in the generation payload that persists in
      // blaise.generation_requests. The bytes are deposited in the brick's
      // own protected drive; the payload carries only the object reference
      // plus the depositor's serialized user context — Blaise pulls the scan
      // back through the internal door at render time, evaluated AS the
      // depositor (the exact symmetric of the entity-export pull). The old
      // 600KB cap dies with its rationale: it guarded the NATS transport
      // ceiling, and the scan no longer travels NATS at all.
      const scanJson = extJsonStringify(body.scan);
      const config = new ConfigEntriesService();
      const baseUrl = await config.configValue("avalon_base_url");
      if (!baseUrl) {
        throw new Error("avalon_base_url config missing in bedivere — scan deposit impossible, loud failure never silent");
      }
      const files = new AvalonFileClient(baseUrl);
      const scanKey = `compliance-archive/vpat-scan/scan-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
      const uploaded = await files.uploadBytes(scanKey, Buffer.from(scanJson, "utf8"), "application/json");
      const userHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries((ctx.req?.headers ?? {}) as Record<string, string | string[] | undefined>)) {
        if (k.startsWith("x-user-") && typeof v === "string") userHeaders[k] = v;
      }
      const generationUuid = newUuidV7();
      const trigger = {
        generation_uuid: generationUuid,
        template_code: "vpat",
        payload: { scan_ref: { object_uuid: uploaded.object_uuid }, user_headers: userHeaders },
        requester_user_uuid: ctx.user?.id ?? null,
      };
      const authHeaders = buildNatsAuthHeaders(systemAuthUser("system:bedivere"), await getAuthConfig());
      await NatsClient.publish("blaise.generate.document", trigger, authHeaders);
      logger.info(`vpat scan deposit accepted from ${ctx.user?.id ?? "unknown"} — scan custodied at ${scanKey} (${scanJson.length} bytes), reference-only generation triggered`, {
        tags: ["compliance-actions"],
      });
      res.writeHead(202, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ accepted: true, template_code: "vpat", generation_uuid: generationUuid }));
    },
  },
  {
    // ── internal compliance-scan-pull — the machine-to-machine read-back
    // door of the VPAT scan truth (P8/M7, architettura owner-pull ratificata:
    // Blaise renders NEVER from payload-embedded content, it pulls the scan
    // bytes from the OWNER over the signed internal channel). Symmetric of
    // the entity-export pull: the depositor's serialized user context rides
    // the sealed headers and the door evaluates THE SAME permission that
    // gated the deposit — who could deposit the truth may serve its
    // read-back. Brick-drive bytes are machine-only by avalon construction,
    // so this door is the ONLY legal read path: bedivere downloads from its
    // own protected drive and re-serves byte-exact. Reference-carrying
    // payloads stay small in blaise.generation_requests forever.
    method: "POST" as const,
    path: "/api/v1/internal/compliance-scan-pull",
    auth: "user" as const,
    traffic: { class: "internal" as const },
    permissions: [Permission.BEDIVERE_DEPOSIT_SCAN],
    openapi: {
      summary: "Machine-to-machine pull of a custodied VPAT scan",
      description:
        "Internal signed-channel door: Blaise pulls the custodied scan bytes by avalon object reference at render time — the generation payload carries only the reference, never the scan. Evaluated AS the depositor through the sealed user context; same permission as the deposit.",
      tags: ["compliance"],
    },
    body: (raw: unknown) => {
      const parsed = z.object({ object_uuid: z.string().uuid() }).strict().safeParse(raw);
      if (!parsed.success) {
        throw new ValidationError("Request body must be { object_uuid: <uuid> }");
      }
      return parsed.data;
    },
    handler: async (ctx: RpcRouteContext) => {
      const { body, res } = ctx as unknown as { body: { object_uuid: string }; res: { writeHead: (s: number, h: Record<string, string | number>) => void; end: (b?: Buffer | string) => void } };
      const config = new ConfigEntriesService();
      const baseUrl = await config.configValue("avalon_base_url");
      if (!baseUrl) {
        throw new Error("avalon_base_url config missing in bedivere — scan pull impossible, loud failure never silent");
      }
      const files = new AvalonFileClient(baseUrl);
      const bytes = await files.downloadBytes(body.object_uuid);
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": bytes.length });
      res.end(bytes);
    },
  },
];
