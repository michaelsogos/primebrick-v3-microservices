/**
 * USER_LOCKED semantic event — BE-owned authoring source and emission helper.
 *
 * The login flow detects the security fact; this module owns only the governed
 * event contract and emission mechanics. The platform envelope is composed by
 * `makeDomainEventEmitter` — callers never write `event`.
 */
import { z } from "zod";
import { deriveModuleEventsDecl, LANG_RE, makeDomainEventEmitter } from "@primebrick/sdk";

export const USER_LOCKED_SUBJECT = "events.api.user_profile.on.locked" as const;

const USER_LOCKED_SNAPSHOT = z.object({
  uuid: z.string().uuid().meta({ description: "Locked user_profiles row uuid." }),
  email: z.string().email().optional().meta({ description: "User email address — the notification recipient when present." }),
  display_name: z.string().optional().meta({ description: "User display name." }),
  idp_username: z.string().optional().meta({ description: "IDP-side username mirror, never the canonical identity." }),
  idp_org: z.string().optional().meta({ description: "IDP organization mirror." }),
});

const USER_LOCKED_PAYLOAD = z.object({
  entity: USER_LOCKED_SNAPSHOT.meta({
    description: "Direct snapshot of the locked user profile — never before/after/delta.",
  }),
  notification: z.object({
    user_locale: z.string().regex(LANG_RE).optional().meta({
      format: "lang",
      description: "Raw user-interface locale preference when present; EmailSender owns any notification fallback/default resolution.",
    }),
  }).optional().meta({ description: "Recipient-facing notification facts observed at the source, never resolved defaults." }),
  lockout: z.object({
    attempted_username: z.string().min(1).meta({ description: "Username submitted in the locked login attempt." }),
    locked_minutes: z.number().int().positive().optional().meta({ description: "Lockout duration in minutes when the IDP reports it." }),
    event_at: z.iso.datetime().meta({ description: "RFC 3339 timestamp of the lockout observation." }),
  }).meta({ description: "Security lockout facts observed by the authentication flow." }),
});

export const USER_LOCKED_EVENT_SOURCES = {
  [USER_LOCKED_SUBJECT]: {
    schema: USER_LOCKED_PAYLOAD,
    payload_schema: z.toJSONSchema(USER_LOCKED_PAYLOAD),
    label_key: "app.events.user_locked.label",
    description_key: "app.events.user_locked.desc",
    entity: { entity: "user_profile", table: "user_profiles" },
  },
} as const;

export const USER_LOCKED_EVENTS_DECL = deriveModuleEventsDecl(USER_LOCKED_EVENT_SOURCES);

const emitDomainEvent = makeDomainEventEmitter({
  serviceCode: "api",
  events: USER_LOCKED_EVENT_SOURCES,
});

export interface EmitUserLockedEventInput {
  user: {
    uuid: string;
    email?: string;
    display_name?: string;
    idp_username?: string;
    idp_org?: string;
  };
  attempted_username: string;
  locked_minutes?: number;
  user_locale?: string;
  event_at: string;
  headers?: Record<string, string>;
}

export interface EmitUserLockedEventDeps {
  /** Atomic business-onset gate — Redis `SET NX PX` in production, injected in tests. */
  acquire_onset: (key: string, ttl_ms: number) => Promise<boolean>;
}

export function userLockedOnsetKey(userUuid: string): string {
  return `primebrick:auth:user_locked:${userUuid}`;
}

export async function emitUserLockedEvent(
  input: EmitUserLockedEventInput,
  deps: EmitUserLockedEventDeps,
): Promise<boolean> {
  const ttlMs = Math.max(1, input.locked_minutes ?? 1) * 60_000;
  const acquired = await deps.acquire_onset(userLockedOnsetKey(input.user.uuid), ttlMs);
  if (!acquired) return false;
  await emitDomainEvent.emit(USER_LOCKED_SUBJECT, {
    actor: "system:api",
    entity: { uuid: input.user.uuid },
    headers: input.headers,
    payload: {
      entity: { ...input.user },
      ...(input.user_locale ? { notification: { user_locale: input.user_locale } } : {}),
      lockout: {
        attempted_username: input.attempted_username,
        ...(input.locked_minutes !== undefined ? { locked_minutes: input.locked_minutes } : {}),
        event_at: input.event_at,
      },
    },
  });
  return true;
}

export interface UserLockedLoginFailureInput {
  attempted_username: string;
  idp_org: string;
  failure_reason: string;
  headers?: Record<string, string>;
}

export interface UserLockedLoginFailureDeps extends EmitUserLockedEventDeps {
  find_user: (attempted_username: string, idp_org: string) => Promise<EmitUserLockedEventInput["user"] | null>;
  find_ui_locale: (user_uuid: string) => Promise<unknown>;
  /** IDP-side lockout duration facts — the application-config channel for
   *  contracts (like this Casdoor) whose frozen message never carries the
   *  duration inline. Best-effort: absent/failing means minutes stay out of
   *  the payload, never blocks the security emission. */
  find_locked_minutes?: () => Promise<number | undefined>;
}

export function parseUserLockedMinutes(failure_reason: string): number | undefined {
  const match = /locked for (\d+) minutes?/i.exec(failure_reason);
  return match ? Number.parseInt(match[1]!, 10) : undefined;
}

/**
 * Lockout detection on the IDP wire — empirically verified against the live
 * Casdoor contract (auth_events failure_reason evidence, 2026-12-17): the
 * frozen state answers `you have 0 remaining chances` — zero first appears on
 * the locking attempt itself and persists across every attempt inside the
 * freeze window, so the first zero IS the business onset. The legacy
 * `too many times` marker stays for forward/backward contract drift.
 */
export function isUserLockedFailure(failure_reason: string): boolean {
  return /too many times/i.test(failure_reason) || /you have 0 remaining chances/i.test(failure_reason);
}

export async function emitUserLockedForLoginFailure(
  input: UserLockedLoginFailureInput,
  deps: UserLockedLoginFailureDeps,
): Promise<boolean> {
  if (!isUserLockedFailure(input.failure_reason)) return false;
  const user = await deps.find_user(input.attempted_username, input.idp_org);
  if (!user) return false;
  const preferred = await deps.find_ui_locale(user.uuid);
  const user_locale = typeof preferred === "string" && preferred.length > 0 ? preferred : undefined;
  // Lockout duration facts: the inline message parse wins when the contract
  // carries it; otherwise the IDP application-config channel (never blocks
  // the emission, only positive durations are honest facts — zero/negative
  // encode freeze-forever semantics this contract does not know).
  let locked_minutes = parseUserLockedMinutes(input.failure_reason);
  if (locked_minutes === undefined && deps.find_locked_minutes) {
    try {
      const fromConfig = await deps.find_locked_minutes();
      if (typeof fromConfig === "number" && fromConfig > 0) locked_minutes = fromConfig;
    } catch {
      // best-effort facts channel — the security emission never depends on it
    }
  }
  return emitUserLockedEvent({
    user,
    attempted_username: input.attempted_username,
    locked_minutes,
    user_locale,
    event_at: new Date().toISOString(),
    headers: input.headers,
  }, deps);
}
