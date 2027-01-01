/**
 * conformity-event-actions-route — the register of human work on everything
 * out of place (arch-conformity-center DESIGN TIC DEFINITIVO 2027-01-01,
 * ratifica D1). The write surface of conformity_events is ACTIONS-ONLY by
 * construction: the entity CRUD exposes reads, because the lifecycle —
 * birth-at-first-decision, the guarded transitions — is machine business
 * logic a raw CRUD write would bypass.
 *
 * `conformity_event_take_charge` — birth or adoption: the operator takes
 * the subject in charge. From null-row the register row is born in
 * preso_in_carico; on an existing row already preso_in_carico the action
 * is idempotent (same row back — a double click is never a duplicate);
 * on a closed row (risolto/non_applicabile) it is refused: reopen first.
 *
 * `conformity_event_mark_not_applicable` — dual mode: with subject_type +
 * subject_uuid the row is born directly in non_applicabile (triage says
 * noise without ever taking charge); with uuid it transitions an existing
 * preso_in_carico row. One row per subject, always.
 *
 * `conformity_event_mark_resolved` — the work is done: preso_in_carico →
 * risolto, guarded. On any other state the refusal is loud and the row
 * UNTOUCHED.
 *
 * `conformity_event_reopen` — risolto | non_applicabile → preso_in_carico:
 * the verdict was wrong, the work resumes.
 *
 * Every write is optimistic-concurrency carried (version-checked by the
 * DomainService update path) and audit-trailed free by construction.
 */
import type { RpcRoute } from "@primebrick/sdk";
import { Permission, ValidationError, extJsonStringify } from "@primebrick/sdk";
import { z } from "zod";
import { ConformityEventsService } from "../../modules/security/conformity-events.service.js";
import {
  CONFORMITY_EVENT_TRANSITIONS,
  CONFORMITY_SUBJECT_TYPES,
  type ConformityEventState,
} from "../../domain/entities/conformity_event_entity.js";

const subjectBody = (raw: unknown): {
  subject_type: string;
  subject_uuid: string;
  subject_label?: string;
  assigned_to?: string;
  note?: string;
} => {
  const parsed = z
    .object({
      subject_type: z.enum(CONFORMITY_SUBJECT_TYPES),
      subject_uuid: z.string().uuid(),
      subject_label: z.string().max(500).optional(),
      assigned_to: z.string().uuid().optional(),
      note: z.string().max(10_000).optional(),
    })
    .strict()
    .safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError("Request body must be { subject_type, subject_uuid, subject_label?, assigned_to?, note? }");
  }
  return parsed.data;
};

const transitionBody = (raw: unknown): { uuid: string; note?: string } => {
  const parsed = z
    .object({
      uuid: z.string().uuid(),
      note: z.string().max(10_000).optional(),
    })
    .strict()
    .safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError("Request body must be { uuid, note? }");
  }
  return parsed.data;
};

const dualBody = (raw: unknown): { uuid?: string; subject_type?: string; subject_uuid?: string; subject_label?: string; note?: string } => {
  const parsed = z
    .object({
      uuid: z.string().uuid().optional(),
      subject_type: z.enum(CONFORMITY_SUBJECT_TYPES).optional(),
      subject_uuid: z.string().uuid().optional(),
      subject_label: z.string().max(500).optional(),
      note: z.string().max(10_000).optional(),
    })
    .strict()
    .safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError("Request body must be { uuid? } or { subject_type, subject_uuid } with optional note");
  }
  const data = parsed.data;
  if (!data.uuid && !(data.subject_type && data.subject_uuid)) {
    throw new ValidationError("Either uuid (transition an existing row) or subject_type + subject_uuid (birth in non_applicabile) is required");
  }
  return data;
};

const notFound = (ctx: { res: { writeHead: (s: number, h: Record<string, string>) => void; end: (b: string) => void } }): void => {
  // Existence-hiding — the probe learns exactly what a nonexistent
  // row teaches, indistinguishable either way.
  ctx.res.writeHead(404, { "Content-Type": "application/problem+json" });
  ctx.res.end(extJsonStringify({ type: "https://primebrick.io/errors/NOT_FOUND", title: "Not Found", status: 404 }));
};

const conflict = (message: string): never => {
  // 409-class refusal — the machine explicit, the row untouched. The
  // platform error taxonomy carries ValidationError as 400-class; the
  // lifecycle guard uses it with the graph spelled out (precedent:
  // security_incident_transition).
  throw new ValidationError(message);
};

/** Finds the register row for a subject, or null — the register measures
 *  human work, so absence is the normal state of the world. */
async function findBySubject(service: ConformityEventsService, subjectType: string, subjectUuid: string) {
  return service.findBySubject(subjectType, subjectUuid).catch(() => null);
}

async function guardedTransition(
  service: ConformityEventsService,
  uuid: string,
  target: ConformityEventState,
  note: string | undefined,
  ctx: { res: { writeHead: (s: number, h: Record<string, string>) => void; end: (b: string) => void } },
): Promise<Record<string, unknown> | null> {
  const row = (await service.get(uuid).catch(() => null)) as Record<string, unknown> | null;
  if (!row) {
    notFound(ctx);
    return null;
  }
  const current = row.state as ConformityEventState;
  const legal = CONFORMITY_EVENT_TRANSITIONS[current] ?? [];
  if (!legal.includes(target)) {
    conflict(
      `Illegal transition ${current} -> ${target}. Reachable states from ${current}: [${legal.join(", ") || "none"}] — the row is untouched`,
    );
  }
  const write: Record<string, unknown> & { version: bigint } = { state: target, version: row.version as bigint };
  if (note !== undefined) write.note = note;
  return (await service.update(uuid, write)) as unknown as Record<string, unknown>;
}

export const conformityEventActionRoutes: RpcRoute[] = [
  {
    method: "POST" as const,
    path: "/api/v1/actions/conformity_event_take_charge",
    auth: "user" as const,
    permissions: [Permission.BEDIVERE_CONFORMITY_EVENT_CREATE_SINGLE],
    openapi: {
      summary: "Take a conformity subject in charge",
      description:
        "Birth or adoption in the work register: from no row the register row is born in state preso_in_carico — the absence of a row is what marks a subject as untriaged, the row is born at the first human decision. On an existing row already preso_in_carico the action is idempotent (a double click is never a duplicate); on a closed row it is refused — reopen first.",
      tags: ["conformity_events"],
    },
    body: (raw: unknown) => subjectBody(raw),
    handler: async (ctx) => {
      const body = ctx.body as ReturnType<typeof subjectBody>;
      const service = new ConformityEventsService();
      const existing = await findBySubject(service, body.subject_type, body.subject_uuid);

      if (existing) {
        if (existing.state === "preso_in_carico") {
          // Idempotent adoption — same row back, never a duplicate.
          ctx.res.writeHead(200, { "Content-Type": "application/json" });
          ctx.res.end(extJsonStringify(existing));
          return;
        }
        conflict(
          `The subject already has a register row in state ${existing.state} — reopen it instead of taking charge again. The row is untouched`,
        );
      }

      const created = await service.create({
        subject_type: body.subject_type,
        subject_uuid: body.subject_uuid,
        subject_label: body.subject_label ?? null,
        state: "preso_in_carico",
        assigned_to: body.assigned_to ?? null,
        note: body.note ?? null,
      } as Record<string, unknown>);

      ctx.res.writeHead(200, { "Content-Type": "application/json" });
      ctx.res.end(extJsonStringify(created));
    },
  },
  {
    method: "POST" as const,
    path: "/api/v1/actions/conformity_event_mark_not_applicable",
    auth: "user" as const,
    permissions: [Permission.BEDIVERE_CONFORMITY_EVENT_CREATE_SINGLE],
    openapi: {
      summary: "Mark a conformity subject as not applicable",
      description:
        "Dual mode: with subject_type + subject_uuid the register row is born directly in non_applicabile (triage verdict without ever taking charge); with uuid it transitions an existing preso_in_carico row. One row per subject — a second birth on the same subject is refused.",
      tags: ["conformity_events"],
    },
    body: (raw: unknown) => dualBody(raw),
    handler: async (ctx) => {
      const body = ctx.body as ReturnType<typeof dualBody>;
      const service = new ConformityEventsService();

      if (body.uuid) {
        const updated = await guardedTransition(service, body.uuid, "non_applicabile", body.note, ctx);
        if (!updated) return;
        ctx.res.writeHead(200, { "Content-Type": "application/json" });
        ctx.res.end(extJsonStringify(updated));
        return;
      }

      const existing = await findBySubject(service, body.subject_type as string, body.subject_uuid as string);
      if (existing) {
        conflict(
          `The subject already has a register row in state ${existing.state} — transition it instead of a second birth. The row is untouched`,
        );
      }

      const created = await service.create({
        subject_type: body.subject_type,
        subject_uuid: body.subject_uuid,
        subject_label: body.subject_label ?? null,
        state: "non_applicabile",
        assigned_to: null,
        note: body.note ?? null,
      } as Record<string, unknown>);

      ctx.res.writeHead(200, { "Content-Type": "application/json" });
      ctx.res.end(extJsonStringify(created));
    },
  },
  {
    method: "POST" as const,
    path: "/api/v1/actions/conformity_event_mark_resolved",
    auth: "user" as const,
    permissions: [Permission.BEDIVERE_CONFORMITY_EVENT_UPDATE_SINGLE],
    openapi: {
      summary: "Mark the register work as resolved",
      description:
        "The work is done: preso_in_carico → risolto, guarded. On any other state the refusal is loud with the lifecycle graph explicit and the row untouched.",
      tags: ["conformity_events"],
    },
    body: (raw: unknown) => transitionBody(raw),
    handler: async (ctx) => {
      const body = ctx.body as ReturnType<typeof transitionBody>;
      const service = new ConformityEventsService();
      const updated = await guardedTransition(service, body.uuid, "risolto", body.note, ctx);
      if (!updated) return;
      ctx.res.writeHead(200, { "Content-Type": "application/json" });
      ctx.res.end(extJsonStringify(updated));
    },
  },
  {
    method: "POST" as const,
    path: "/api/v1/actions/conformity_event_reopen",
    auth: "user" as const,
    permissions: [Permission.BEDIVERE_CONFORMITY_EVENT_UPDATE_SINGLE],
    openapi: {
      summary: "Reopen a closed register row",
      description:
        "The verdict was wrong or the problem is back: risolto or non_applicabile → preso_in_carico, guarded. The row is never duplicated — reopen resumes the same register row.",
      tags: ["conformity_events"],
    },
    body: (raw: unknown) => transitionBody(raw),
    handler: async (ctx) => {
      const body = ctx.body as ReturnType<typeof transitionBody>;
      const service = new ConformityEventsService();
      const updated = await guardedTransition(service, body.uuid, "preso_in_carico", body.note, ctx);
      if (!updated) return;
      ctx.res.writeHead(200, { "Content-Type": "application/json" });
      ctx.res.end(extJsonStringify(updated));
    },
  },
];
