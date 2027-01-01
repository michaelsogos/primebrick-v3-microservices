/**
 * incident-actions-route — the GDPR breach-response workflow actions
 * (arch-security-detection-alerting-breach-response task 7, ratifica
 * 2026-12-23). The write surface of security_incidents is ACTIONS-ONLY
 * by construction: the entity CRUD exposes reads, because the legal
 * invariants — the 72h deadline arithmetic, the guarded lifecycle — are
 * machine business logic that a raw CRUD write would bypass.
 *
 * `security_incident_open` — opens an incident: the operator declares
 * awareness (default: now — Art. 33 counts from awareness, never from
 * detection), the machine computes authority_deadline = awareness + 72h
 * ONCE, immutable. Optional source_anomaly_uuid carries the detection
 * evidence link — validated for existence when present (a dangling
 * evidence reference is a corrupt incident at birth).
 *
 * `security_incident_transition` — the lifecycle machine: target_state
 * must be reachable from the current state per INCIDENT_TRANSITIONS,
 * else loud 400-class refusal with the legal graph explicit and the row
 * UNTOUCHED. The CLOSED guard: an incident whose assessment requires
 * data-subject communication (subjects_required) cannot close before
 * SUBJECTS_NOTIFIED — the regulation's obligation is not optional.
 * Transition stamps (confirmed_at, authority_notified_at, ...) are
 * machine-written at the transition instant — never operator-editable.
 */
import type { RpcRoute } from "@primebrick/sdk";
import { Permission, ValidationError, extJsonStringify } from "@primebrick/sdk";
import { z } from "zod";
import { SecurityIncidentsService } from "../../modules/security/security-incidents.service.js";
import { SecurityAnomaliesService } from "../../modules/security/security-anomalies.service.js";
import {
  INCIDENT_STATES,
  INCIDENT_TRANSITIONS,
  type IncidentState,
} from "../../domain/entities/security_incident_entity.js";

const AUTHORITY_WINDOW_MS = 72 * 3600_000; // Art. 33 — 72 ore dalla awareness

const openBody = (raw: unknown): {
  title: string;
  description?: string;
  awareness_at?: string;
  source_anomaly_uuid?: string;
} => {
  const parsed = z
    .object({
      title: z.string().min(1).max(200),
      description: z.string().max(10_000).optional(),
      awareness_at: z.iso.datetime().optional(),
      source_anomaly_uuid: z.string().uuid().optional(),
    })
    .strict()
    .safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError("Request body must be { title, description?, awareness_at?, source_anomaly_uuid? }");
  }
  return parsed.data;
};

const transitionBody = (raw: unknown): {
  uuid: string;
  target_state: IncidentState;
  subjects_required?: boolean;
  affected_records_estimate?: number;
} => {
  const parsed = z
    .object({
      uuid: z.string().uuid(),
      target_state: z.enum(INCIDENT_STATES),
      subjects_required: z.boolean().optional(),
      affected_records_estimate: z.number().int().nonnegative().optional(),
    })
    .strict()
    .safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError("Request body must be { uuid, target_state, subjects_required?, affected_records_estimate? }");
  }
  return parsed.data as { uuid: string; target_state: IncidentState; subjects_required?: boolean; affected_records_estimate?: number };
};

const notFound = (ctx: { res: { writeHead: (s: number, h: Record<string, string>) => void; end: (b: string) => void } }): void => {
  // Existence-hiding — the probe learns exactly what a nonexistent
  // incident teaches, indistinguishable either way.
  ctx.res.writeHead(404, { "Content-Type": "application/problem+json" });
  ctx.res.end(extJsonStringify({ type: "https://primebrick.io/errors/NOT_FOUND", title: "Not Found", status: 404 }));
};

export const incidentActionRoutes: RpcRoute[] = [
  {
    method: "POST" as const,
    path: "/api/v1/actions/security_incident_open",
    auth: "user" as const,
    permissions: [Permission.BEDIVERE_SECURITY_INCIDENT_CREATE_SINGLE],
    openapi: {
      summary: "Open a GDPR security incident",
      description:
        "Opens a breach-workflow incident: the operator declares the awareness instant (Art. 33 counts 72 hours from awareness — never from detection, never from row creation), the machine computes the immutable authority deadline as awareness + 72h. An optional source anomaly uuid links the detection that raised awareness — validated for existence, since a dangling evidence reference is a corrupt incident at birth. Awareness may also be external (a reporter, a customer, the authority itself), so the link is never mandatory.",
      tags: ["security_incidents"],
    },
    body: (raw: unknown) => openBody(raw),
    handler: async (ctx) => {
      const body = ctx.body as ReturnType<typeof openBody>;
      const service = new SecurityIncidentsService();

      if (body.source_anomaly_uuid) {
        const anomalies = new SecurityAnomaliesService();
        const anomaly = await anomalies.get(body.source_anomaly_uuid).catch(() => null);
        if (!anomaly) {
          throw new ValidationError("source_anomaly_uuid references a security_anomaly that does not exist — a dangling evidence reference is a corrupt incident at birth");
        }
      }

      const awareness = body.awareness_at ? new Date(body.awareness_at) : new Date();
      const deadline = new Date(awareness.getTime() + AUTHORITY_WINDOW_MS);

      const created = await service.create({
        state: "OPEN",
        title: body.title,
        description: body.description ?? null,
        source_anomaly_uuid: body.source_anomaly_uuid ?? null,
        awareness_at: awareness,
        authority_deadline: deadline,
      } as Record<string, unknown>);

      ctx.res.writeHead(200, { "Content-Type": "application/json" });
      ctx.res.end(extJsonStringify(created));
    },
  },
  {
    method: "POST" as const,
    path: "/api/v1/actions/security_incident_transition",
    auth: "user" as const,
    permissions: [Permission.BEDIVERE_SECURITY_INCIDENT_UPDATE_SINGLE],
    openapi: {
      summary: "Advance a security incident through the GDPR lifecycle",
      description:
        "Guarded lifecycle machine: the target state must be reachable from the current state (OPEN, ASSESSING, CONFIRMED_BREACH or NOT_A_BREACH, AUTHORITY_NOTIFIED, SUBJECTS_NOTIFIED, CLOSED — with the terminal shortcuts the regulation admits). Illegal transitions are refused loudly with the legal graph explicit and the row untouched. An incident requiring data-subject communication cannot close before SUBJECTS_NOTIFIED. Transition stamps are machine-written at the transition instant. Assessment outcomes (subjects_required, affected_records_estimate) may ride the CONFIRMED_BREACH transition.",
      tags: ["security_incidents"],
    },
    body: (raw: unknown) => transitionBody(raw),
    handler: async (ctx) => {
      const body = ctx.body as ReturnType<typeof transitionBody>;
      const service = new SecurityIncidentsService();
      const incident = await service.get(body.uuid).catch(() => null);
      if (!incident) {
        notFound(ctx);
        return;
      }

      const row = incident as unknown as {
        state: IncidentState;
        subjects_required: boolean | null;
        subjects_notified_at: string | null;
        version: bigint;
      };
      const legal = INCIDENT_TRANSITIONS[row.state] ?? [];
      if (!legal.includes(body.target_state)) {
        throw new ValidationError(
          `Illegal transition ${row.state} -> ${body.target_state}. Reachable states from ${row.state}: [${legal.join(", ") || "none — terminal"}]`
        );
      }

      // The CLOSED guard — data-subject communication is not optional when
      // the assessment says it is required.
      if (
        body.target_state === "CLOSED" &&
        row.subjects_required === true &&
        !row.subjects_notified_at
      ) {
        throw new ValidationError(
          "CLOSED refused: the assessment requires data-subject communication (Art. 34) and SUBJECTS_NOTIFIED has not been reached — the obligation is not optional"
        );
      }

      const now = new Date();
      const stamp: Partial<Record<IncidentState, string>> = {
        CONFIRMED_BREACH: "confirmed_at",
        AUTHORITY_NOTIFIED: "authority_notified_at",
        SUBJECTS_NOTIFIED: "subjects_notified_at",
        CLOSED: "closed_at",
      };

      // Optimistic concurrency — the transition applies to the exact row
      // version the guard validated: a concurrent transition fails loudly
      // instead of silently corrupting the lifecycle.
      const write: Record<string, unknown> & { version: bigint } = { state: body.target_state, version: row.version };
      const stampField = stamp[body.target_state];
      if (stampField) write[stampField] = now;
      if (body.subjects_required !== undefined) write.subjects_required = body.subjects_required;
      if (body.affected_records_estimate !== undefined) write.affected_records_estimate = BigInt(body.affected_records_estimate);

      const updated = await service.update(body.uuid, write);

      ctx.res.writeHead(200, { "Content-Type": "application/json" });
      ctx.res.end(extJsonStringify(updated));
    },
  },
];
