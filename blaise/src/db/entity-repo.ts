/**
 * entity-repo — shared helpers for entity services.
 *
 * Entity services draw their Repository from `getDal()` (the DAL gateway
 * owns the pool + schema-domain guard) — no ad-hoc `new Repository(pool)`
 * and no `dal.repository()` leak into consumers. `getDal()` only resolves
 * after `initDal()` ran inside `createMicroservice`, so services call it
 * inside their constructor/first use, never at module import time.
 */
import { requireActor, getSession, type Session } from "@primebrick/sdk";

/** Actor supplier for entity-service audit stamping. */
export function entityActor(): string {
  return requireActor();
}

/** Permission supplier for ownership enforcement — the ALS session's
 *  flattened grants, populated by the HTTP pipeline at session
 *  establishment. `undefined` outside any session: the dal treats it as
 *  the internal/system path (enforcement bypassed by design); a session
 *  WITHOUT permissions fails closed inside the dal. */
export function entityPermissions(): ReadonlySet<string> | undefined {
  return getSession()?.permissions;
}

/** Minimal session carrying an explicit caller identity — forwarded actors
 *  (NATS envelopes, webhook callers) and `"system:<code>"` fallbacks ride
 *  the same ALS slot an HTTP request resolves, so svc writes get the real
 *  actor through the normal `requireActor` pipeline. */
export const actorSession = (actor: string): Session => ({
  actor,
  roles: [],
  idpCode: null,
  idpOrg: null,
  idpUsername: null,
});
