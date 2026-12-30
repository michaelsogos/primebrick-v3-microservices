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
    body: JSON.stringify({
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
  const identity = (await res.json()) as { id: string };
  return { id: identity.id, login_id: loginId };
}

/** Lookup an identity by kratos uuid. Null when absent — never throws on 404. */
export async function getKratosIdentity(id: string): Promise<KratosIdentity | null> {
  const res = await kratosAdminFetch(`/identities/${id}`);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`kratos identity lookup failed (${res.status})`);
  }
  const identity = (await res.json()) as { id: string; traits?: { login_id?: string } };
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
  const identity = (await current.json()) as { schema_id: string; traits: unknown; state?: string };
  const res = await kratosAdminFetch(`/identities/${id}`, {
    method: "PUT",
    body: JSON.stringify({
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
  const list = (await res.json()) as Array<{ id: string; traits?: { login_id?: string } }>;
  const hit = list.find((i) => i.traits?.login_id === loginId);
  return hit ? { id: hit.id, login_id: loginId } : null;
}
