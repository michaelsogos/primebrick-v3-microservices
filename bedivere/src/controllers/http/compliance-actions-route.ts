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
import { Permission, ValidationError, logger } from "@primebrick/sdk";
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
        ctx.res.end(JSON.stringify({ type: "https://primebrick.io/errors/NOT_FOUND", title: "Not Found", status: 404 }));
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
];
