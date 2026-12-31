/**
 * kratos-session-stash — the step-up session custody (W3.5-A, design ratified
 * 2026-12-31: ai-plans/iam-casdoor-retirement.md).
 *
 * Internal step-up verification is kratos-native: the engine verifies the
 * proof inside the user's own session — native brute-force protection, native
 * recovery-code support, zero secret duplication in our database. The price
 * of admission is that a kratos session must exist at step-up time — and
 * lancelot never retains one across requests by default.
 *
 * This stash is the governed exception: at login completion the kratos
 * session material (the bearer session token for password logins, the
 * session cookie jar for passkey sign-ins) is retained server-side, keyed by
 * the platform user uuid, cache-port backed with in-memory fallback — the
 * same paradigm as the ory pending parking. The material never crosses to
 * the browser, never lands in the database, and dies with the kratos session
 * expiry it carries. Sensitivity is honest: the material can drive settings
 * flows on the engine — same class as the session custody already accepted
 * for the login chain — but reading it requires being inside the private
 * network, where the attacker already owns the database.
 */
import { getCachePort } from "../../../../cache/cache-port-holder.js";
import type { KratosJarState } from "./kratos-flows.js";

export interface StashedKratosSession {
  /** Bearer session token — password-login sessions. */
  session_token?: string;
  /** Serialized session cookie jar — passkey (browser-flow) sign-ins. */
  jar_state?: KratosJarState;
  /** Epoch ms — the kratos session expiry captured at login, when known. */
  expires_at?: number;
}

const STASH_PREFIX = "mfa-kratos-session:";
/** Upper bound when the session expiry is unknown — kratos sessions never outlive 30d. */
const STASH_FALLBACK_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const stashMemory = new Map<string, StashedKratosSession>();

function ttlOf(entry: StashedKratosSession): number {
  if (entry.expires_at) {
    const remaining = entry.expires_at - Date.now();
    if (remaining > 0) return remaining;
  }
  return STASH_FALLBACK_TTL_MS;
}

export async function stashKratosSession(userUuid: string, entry: StashedKratosSession): Promise<void> {
  const cache = getCachePort();
  if (cache) {
    await cache.set(STASH_PREFIX + userUuid, entry, ttlOf(entry));
    return;
  }
  stashMemory.set(userUuid, entry);
}

export async function loadKratosSession(userUuid: string): Promise<StashedKratosSession | null> {
  const cache = getCachePort();
  const entry = cache
    ? await cache.get<StashedKratosSession>(STASH_PREFIX + userUuid)
    : (stashMemory.get(userUuid) ?? null);
  if (!entry) return null;
  if (entry.expires_at && Date.now() > entry.expires_at) return null;
  return entry;
}

export async function dropKratosSession(userUuid: string): Promise<void> {
  const cache = getCachePort();
  if (cache) {
    await cache.del(STASH_PREFIX + userUuid);
    return;
  }
  stashMemory.delete(userUuid);
}
