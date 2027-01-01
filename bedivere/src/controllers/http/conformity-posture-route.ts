/**
 * conformity-posture-route — the server-side aggregation endpoint of the
 * conformity center (arch-conformity-center DESIGN TIC DEFINITIVO §7 —
 * evoluzione contract item 9 ratificata in TIC: SQL aggregation governed,
 * never raw row extraction; the zero-RPC constraint was explicitly a
 * slice-1 boundary, compliance plan:1433).
 *
 * `conformity_posture` — read-only, permission-gated:
 *   - no body / empty body → the MASTER compact: every section's worst-case
 *     state + headline + href, and the critical strip (everything urgent
 *     anywhere, urgency-ordered) — the three-second answer;
 *   - { section: "security" } → the section detail: triage-bucketed anomaly
 *     counts, open incidents with server-computed hours_remaining, the
 *     30-day daily trend. Slice-A ships the security section; further
 *     sections land with their slices and the endpoint refuses unknown or
 *     unbuilt sections loudly, never with a fabricated empty green.
 */
import type { RpcRoute } from "@primebrick/sdk";
import { Permission, ValidationError, extJsonStringify } from "@primebrick/sdk";
import { z } from "zod";
import { ConformityPostureService } from "../../modules/security/conformity-posture.service.js";

const BUILT_SECTIONS = ["security", "integrity"] as const;

const postureBody = (raw: unknown): { section?: string } => {
  if (raw === undefined || raw === null || (typeof raw === "object" && Object.keys(raw as object).length === 0)) {
    return {};
  }
  const parsed = z.object({ section: z.string().max(40).optional() }).strict().safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError("Request body must be empty (master compact) or { section } (section detail)");
  }
  return parsed.data;
};

export const conformityPostureRoutes: RpcRoute[] = [
  {
    method: "POST" as const,
    path: "/api/v1/actions/conformity_posture",
    auth: "user" as const,
    permissions: [Permission.BEDIVERE_CONFORMITY_POSTURE_READ_ALL],
    openapi: {
      summary: "Compose the conformity posture, server-aggregated",
      description:
        "The conformity center's data plane: empty body returns the master compact (every section's worst-case state plus the critical strip, urgency-ordered); { section } returns the section detail — triage-bucketed counts, incident countdowns in hours_remaining computed at serve time, 30-day daily trend buckets. Aggregation is SQL-side (GROUP BY / date_trunc): the mass data never crosses the wire row-by-row, only the sparse human-decision register does. Unknown or unbuilt sections are a loud refusal, never a fabricated green.",
      tags: ["conformity"],
    },
    body: (raw: unknown) => postureBody(raw),
    handler: async (ctx) => {
      const body = ctx.body as ReturnType<typeof postureBody>;
      const service = new ConformityPostureService();

      if (!body.section) {
        const master = await service.master();
        ctx.res.writeHead(200, { "Content-Type": "application/json" });
        ctx.res.end(extJsonStringify(master));
        return;
      }

      if (body.section === "security") {
        const detail = await service.securitySection();
        ctx.res.writeHead(200, { "Content-Type": "application/json" });
        ctx.res.end(
          extJsonStringify({
            section: "security",
            generated_at: new Date().toISOString(),
            ...detail,
          }),
        );
        return;
      }

      if (body.section === "integrity") {
        const detail = await service.integritySection();
        ctx.res.writeHead(200, { "Content-Type": "application/json" });
        ctx.res.end(
          extJsonStringify({
            section: "integrity",
            generated_at: new Date().toISOString(),
            ...detail,
          }),
        );
        return;
      }

      if (!(BUILT_SECTIONS as readonly string[]).includes(body.section)) {
        throw new ValidationError(
          `Section "${body.section}" is not built yet — the conformity center ships section by slice and never fabricates an empty green. Built sections: [${BUILT_SECTIONS.join(", ")}]`,
        );
      }
    },
  },
];
