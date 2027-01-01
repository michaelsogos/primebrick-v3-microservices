/**
 * kratos-admin — the platform's administrative client for the Ory Kratos
 * identity store (E4 casdoor retirement).
 *
 * This module owns EVERY privileged write/read against kratos identities:
 * creation with password credentials, lookup, deletion, credential updates.
 * The mechanics mirror the fixture creation proven in the login-ory specs
 * (login-ory-chain.spec.ts:89-130): schema_id "default", composite login_id
 * `{org}:{username}` as the credential identifier, password inside
 * credentials.config.
 *
 * Truth doctrine: kratos is the system of record for AUTHENTICATION
 * (who exists, credential verification); user_profiles is the platform
 * registry mirror (roles, avatars, product state). The two writes are
 * coordinated by the caller (user.service), never hidden inside this client.
 */

import { getOryConfig } from "./ory-config.js";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

export interface KratosIdentityInput {
  org: string;
  username: string;
  email: string;
  password: string;
  display_name?: string | undefined;
}

export interface KratosIdentity {
  id: string;
  login_id: string;
}

/** composite credential identifier — users type usernames, kratos keys on org:username. */
export function compositeLoginId(org: string, username: string): string {
  return `${org}:${username}`;
}

async function kratosAdminFetch(path: string, init?: RequestInit): Promise<Response> {
  const cfg = await getOryConfig();
  if (!cfg) {
    throw new Error("[auth/ory] kratos admin access requested but engine is not ory or config incomplete");
  }
  return fetch(`${cfg.kratos_admin_url}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
}

/**
 * Create an identity with a password credential. Returns the kratos uuid.
 * Throws on conflict (409 — the composite login_id already exists) and on
 * any non-201 answer with the upstream detail in the message.
 */
export async function createKratosIdentity(input: KratosIdentityInput): Promise<KratosIdentity> {
  const loginId = compositeLoginId(input.org, input.username);
  const res = await kratosAdminFetch("/identities", {
    method: "POST",
    body: extJsonStringify({
      schema_id: "default",
      traits: {
        login_id: loginId,
        email: input.email,
        org_code: input.org,
        name: { first: input.display_name ?? input.username, last: "" },
      },
      credentials: { password: { config: { password: input.password } } },
    }),
  });
  if (res.status === 409) {
    throw Object.assign(new Error(`identity already exists: ${loginId}`), { code: "KRATOS_IDENTITY_CONFLICT" });
  }
  if (res.status !== 201) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`kratos identity creation failed (${res.status}): ${detail}`);
  }
  const identity = (await res.text().then((t) => extJsonParse(t))) as { id: string };
  return { id: identity.id, login_id: loginId };
}

/** Lookup an identity by kratos uuid. Null when absent — never throws on 404. */
export async function getKratosIdentity(id: string): Promise<KratosIdentity | null> {
  const res = await kratosAdminFetch(`/identities/${id}`);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`kratos identity lookup failed (${res.status})`);
  }
  const identity = (await res.text().then((t) => extJsonParse(t))) as { id: string; traits?: { login_id?: string } };
  return { id: identity.id, login_id: identity.traits?.login_id ?? "" };
}

/**
 * Replace the password credential of an identity. Kratos carries no dedicated
 * password-change admin endpoint: the credential lives inside the identity
 * object, so the update re-asserts credentials while preserving traits.
 */
export async function setKratosPassword(id: string, newPassword: string): Promise<void> {
  const current = await kratosAdminFetch(`/identities/${id}`);
  if (!current.ok) {
    throw new Error(`kratos identity read-before-update failed (${current.status})`);
  }
  const identity = (await current.text().then((t) => extJsonParse(t))) as { schema_id: string; traits: unknown; state?: string };
  const res = await kratosAdminFetch(`/identities/${id}`, {
    method: "PUT",
    body: extJsonStringify({
      schema_id: identity.schema_id,
      traits: identity.traits,
      credentials: { password: { config: { password: newPassword } } },
    }),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`kratos password update failed (${res.status}): ${detail}`);
  }
}

/** Delete an identity. Idempotent — a missing identity is already deleted. */
export async function deleteKratosIdentity(id: string): Promise<void> {
  const res = await kratosAdminFetch(`/identities/${id}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) {
    throw new Error(`kratos identity deletion failed (${res.status})`);
  }
}

/**
 * List identities whose traits carry the given composite login_id — the
 * duplicate-guard read before creation (kratos create answers 500-shaped
 * errors on conflicts in some versions, so the guard reads first).
 */
export async function findKratosIdentityByLoginId(org: string, username: string): Promise<KratosIdentity | null> {
  const loginId = compositeLoginId(org, username);
  const res = await kratosAdminFetch(`/identities?page_size=250&credentials_identifier=${encodeURIComponent(loginId)}`);
  if (!res.ok) {
    throw new Error(`kratos identity search failed (${res.status})`);
  }
  const list = (await res.text().then((t) => extJsonParse(t))) as Array<{ id: string; traits?: { login_id?: string } }>;
  const hit = list.find((i) => i.traits?.login_id === loginId);
  return hit ? { id: hit.id, login_id: loginId } : null;
}

/**
 * Patch the identity lifecycle state ("active" | "inactive"). Measured
 * mechanics (probe 2026-01-02, ledgered): kratos accepts a JSON-patch on
 * /state; an inactive identity's password login fails natively at the
 * verification step — the state IS the login-time enforcement of record.
 */
export async function setKratosIdentityState(id: string, state: "active" | "inactive"): Promise<void> {
  const res = await kratosAdminFetch(`/identities/${id}`, {
    method: "PATCH",
    body: extJsonStringify([{ op: "replace", path: "/state", value: state }]),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`kratos state patch failed (${res.status}): ${detail}`);
  }
}

/**
 * Sync the email trait on an identity — recovery flows (W4) key on it.
 * Same read-modify-write shape as setKratosPassword: kratos carries no
 * trait-level patch endpoint, the update re-asserts the full object.
 */
export async function updateKratosEmail(id: string, email: string): Promise<void> {
  const current = await kratosAdminFetch(`/identities/${id}`);
  if (!current.ok) {
    throw new Error(`kratos identity read-before-update failed (${current.status})`);
  }
  const identity = (await current.text().then((t) => extJsonParse(t))) as { schema_id: string; traits: Record<string, unknown>; state?: string };
  const res = await kratosAdminFetch(`/identities/${id}`, {
    method: "PUT",
    body: extJsonStringify({
      schema_id: identity.schema_id,
      traits: { ...identity.traits, email },
      ...(identity.state ? { state: identity.state } : {}),
    }),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`kratos email update failed (${res.status}): ${detail}`);
  }
}

/**
 * Verify a password against kratos WITHOUT minting anything the platform
 * keeps — the internal test-login (decision 9, ledgered): kratos exposes no
 * password-check admin endpoint, so verification runs the same public
 * login-flow mechanics the real login uses, and the resulting throwaway
 * kratos session is deleted immediately. Returns true only when kratos
 * accepted the credential pair.
 */
export async function verifyKratosPassword(org: string, username: string, password: string): Promise<boolean> {
  const cfg = await getOryConfig();
  if (!cfg) {
    throw new Error("[auth/ory] password verification requested but engine is not ory or config incomplete");
  }
  const flowRes = await fetch(`${cfg.kratos_public_url}/self-service/login/api`, {
    headers: { Accept: "application/json" },
  });
  const flow = (await flowRes.text().then((t) => extJsonParse(t)).catch(() => null)) as { id?: string } | null;
  if (!flow?.id) {
    throw new Error("kratos verification flow uncreateable");
  }
  const loginId = compositeLoginId(org, username);
  const res = await fetch(`${cfg.kratos_public_url}/self-service/login?flow=${flow.id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: extJsonStringify({ method: "password", identifier: loginId, password }),
  });
  const body = (await res.text().then((t) => extJsonParse(t)).catch(() => null)) as { session_token?: string; session?: { id?: string } } | null;
  if (res.status !== 200 || !body?.session_token) {
    return false;
  }
  // dispose the throwaway session — verification must not mint live state
  const sessionId = body.session?.id;
  if (sessionId) {
    try {
      await kratosAdminFetch(`/sessions/${sessionId}`, { method: "DELETE" });
    } catch {
      // best-effort disposal — an orphan verification session expires on kratos ttl
    }
  }
  return true;
}

/**
 * Delete a credential TYPE of an identity — the admin-reset primitive
 * (W3.5-C). Kratos exposes `DELETE /identities/{id}/credentials/{type}`
 * on the admin plane (measured 204 live in the W3 census): removing `totp`
 * kills the authenticator-app factor, removing `webauthn` kills every
 * passkey. Password is NEVER a legal target here — a reset that deleted
 * the password would lock the user out with no recovery path; the type
 * union is closed by construction.
 *
 * Idempotent: a credential type the identity does not carry answers 404 —
 * already deleted is the target state, never an error.
 */
/**
 * Delete EVERY session of the identity — the admin-reset session death
 * (W3.5-C). Measured: DELETE /admin/identities/{id}/sessions → 204 and the
 * sessions list comes back empty. Fail-closed like the credential deletion:
 * a surviving kratos session can drive settings flows directly on the
 * engine (fresh factor enrollment without any platform involvement) — the
 * stolen-session bypass the reset exists to close.
 */
export async function deleteKratosSessions(id: string): Promise<void> {
  const res = await kratosAdminFetch(`/identities/${id}/sessions`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`kratos session deletion failed (${res.status}): ${detail}`);
  }
}

export async function deleteKratosCredentialType(id: string, type: "totp" | "webauthn" | "lookup_secret"): Promise<void> {
  const res = await kratosAdminFetch(`/identities/${id}/credentials/${type}`, { method: "DELETE" });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    // 404 tolerance is SEMANTIC, never blanket: measured kratos answers the
    // absent-credential case with a reason naming the credential type itself
    // ("You tried to remove a totp but this user have no totp set up"). Any
    // other 404 — identity unknown, route wrong — is a real inconsistency
    // and must stay loud: a silent no-op here is a reset that never happened.
    if (res.status === 404 && detail.includes(type)) return;
    throw new Error(`kratos credential deletion failed (${type}, ${res.status}): ${detail}`);
  }
}
