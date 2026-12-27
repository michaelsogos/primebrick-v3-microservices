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
import { Permission, ValidationError, logger, NatsClient, systemAuthUser, buildNatsAuthHeaders, getAuthConfig, extJsonStringify } from "@primebrick/sdk";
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
    handler: async (ctx: { body: { uuid: string }; res: { writeHead: (s: number, h: Record<string, string | number>) => void; end: (b?: Buffer | string) => void } }) => {
      const service = new ComplianceArtifactsService();
      const artifact = await service.get(ctx.body.uuid).catch(() => null);
      if (!artifact) {
        // Existence-hiding — the probe learns exactly what a nonexistent
        // artifact teaches, indistinguishable either way.
        ctx.res.writeHead(404, { "Content-Type": "application/problem+json" });
        ctx.res.end(extJsonStringify({ type: "https://primebrick.io/errors/NOT_FOUND", title: "Not Found", status: 404 }));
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
        logger.error(`custody integrity mismatch at serve for artifact ${ctx.body.uuid}: custody ${row.sha256} != stored ${actualSha}`, {
          tags: ["compliance-actions"],
        });
        throw new Error("custody integrity mismatch — the stored bytes do not hash to the custody digest");
      }
      ctx.res.writeHead(200, {
        "Content-Type": "application/pdf",
        "Content-Length": bytes.length,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.file_name)}`,
      });
      ctx.res.end(bytes);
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
    handler: async (ctx: { body: { scan: Record<string, unknown> }; user?: { id?: string }; res: { writeHead: (s: number, h: Record<string, string | number>) => void; end: (b?: Buffer | string) => void } }) => {
      // Transport cap — same doctrine as the custody deposit (bytes ride NATS
      // for this class, with a loud cap): the scan is the payload of the
      // generation request, base64-free (already JSON) so the raw serialized
      // size is the honest measure. 600KB leaves headroom under the 1MB
      // transport ceiling; a scan outgrowing it is a design conversation,
      // never a silent truncation.
      const SCAN_CAP_BYTES = 600 * 1024;
      const scanJson = extJsonStringify(ctx.body.scan);
      if (Buffer.byteLength(scanJson, "utf8") > SCAN_CAP_BYTES) {
        ctx.res.writeHead(413, { "Content-Type": "application/problem+json" });
        ctx.res.end(extJsonStringify({
          type: "https://primebrick.io/errors/SCAN_OVERSIZE",
          title: "Scan payload oversize",
          status: 413,
          detail: `scan is ${Buffer.byteLength(scanJson, "utf8")} bytes > cap ${SCAN_CAP_BYTES} — refused loudly, never truncated`,
        }));
        return;
      }
      const trigger = {
        template_code: "vpat",
        payload: { scan: ctx.body.scan },
        requester_user_uuid: ctx.user?.id ?? null,
      };
      const authHeaders = buildNatsAuthHeaders(systemAuthUser("system:bedivere"), await getAuthConfig());
      await NatsClient.publish("blaise.generate.document", trigger, authHeaders);
      logger.info(`vpat scan deposit accepted from ${ctx.user?.id ?? "unknown"} — generation triggered (${scanJson.length} bytes scan)`, {
        tags: ["compliance-actions"],
      });
      ctx.res.writeHead(202, { "Content-Type": "application/json" });
      ctx.res.end(extJsonStringify({ accepted: true, template_code: "vpat" }));
    },
  },
];
