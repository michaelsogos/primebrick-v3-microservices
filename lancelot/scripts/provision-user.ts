/**
 * provision-user — operator bootstrap of a real user on the Ory chain (E4
 * casdoor retirement, W0).
 *
 * The end-user problem this solves: after the Ory migration the login chain
 * is pure kratos/hydra, but no product path nor seed ever provisioned real
 * humans into kratos — every identity in the store was a test fixture and
 * no human could log in. This script is the operator-level bootstrap: it
 * creates the kratos identity (composite login_id `{org}:{username}`,
 * password credential) and links the platform registry row in
 * public.user_profiles to it — inserting the row when absent, RE-LINKING
 * it when a casdoor-era fossil row already carries the username (the
 * fossil's idp_code points at the dead casdoor user id and its roles are
 * empty or string-shaped legacy: both are rewritten to the live truth).
 *
 * Usage (inside the lancelot container or with DATABASE_URL/ORY endpoints
 * reachable):
 *   bun scripts/provision-user.ts <username> <password> [email] [displayName] [org] [rolesCsv]
 *
 * Idempotent: a re-run refreshes the password and the row linkage — never
 * duplicates the identity, never crashes on existing state.
 *
 * Doctrine note: direct SQL for the registry row mirrors setup-casdoor.ts —
 * bootstrap code running before/outside the app's governed write paths.
 */

import "dotenv/config";
import { Pool } from "pg";
import crypto from "crypto";

const DATABASE_URL = process.env.DATABASE_URL || "postgres://primebrick:primebrick_dev@127.0.0.1:5432/primebrick";
const KRATOS_ADMIN = process.env.KRATOS_ADMIN_URL || process.env.ORY_KRATOS_ADMIN_URL || "http://localhost:4434";

const [username, password, emailArg, displayArg, orgArg, rolesCsv] = process.argv.slice(2);
if (!username || !password) {
  console.error("usage: bun scripts/provision-user.ts <username> <password> [email] [displayName] [org] [rolesCsv]");
  process.exit(1);
}

const org = (orgArg || "acme").toLowerCase().replace(/[^a-z0-9]/g, "_");
const email = emailArg || `${username}@${org}.local`;
const displayName = displayArg || username;
const roleNames = (rolesCsv || "administrators").split(",").map((r) => r.trim()).filter(Boolean);
const loginId = `${org}:${username}`;

function compositeRolesObject(orgCode: string, names: string[]) {
  return names.map((name) => ({ name, display_name: name, owner: orgCode }));
}

async function kratosAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${KRATOS_ADMIN}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
}

async function findIdentityByLoginId(): Promise<{ id: string } | null> {
  const res = await kratosAdmin(`/identities?page_size=250&credentials_identifier=${encodeURIComponent(loginId)}`);
  if (!res.ok) throw new Error(`kratos search failed (${res.status})`);
  const list = (await res.json()) as Array<{ id: string; traits?: { login_id?: string } }>;
  return list.find((i) => i.traits?.login_id === loginId) ?? null;
}

async function main() {
  console.log(`Provisioning ${loginId} on the ory chain…`);

  // 1. kratos identity — create or refresh password on the existing one.
  let identityId: string;
  const existing = await findIdentityByLoginId();
  if (existing) {
    identityId = existing.id;
    const current = await kratosAdmin(`/identities/${identityId}`);
    const identity = (await current.json()) as { schema_id: string; traits: unknown };
    const upd = await kratosAdmin(`/identities/${identityId}`, {
      method: "PUT",
      body: JSON.stringify({
        schema_id: identity.schema_id,
        traits: identity.traits,
        credentials: { password: { config: { password } } },
      }),
    });
    if (!upd.ok) throw new Error(`kratos password refresh failed (${upd.status})`);
    console.log("  ↳ identity already in kratos — password refreshed (idempotent re-run).");
  } else {
    const create = await kratosAdmin("/identities", {
      method: "POST",
      body: JSON.stringify({
        schema_id: "default",
        traits: {
          login_id: loginId,
          email,
          org_code: org,
          name: { first: displayName, last: "" },
        },
        credentials: { password: { config: { password } } },
      }),
    });
    if (create.status !== 201) {
      throw new Error(`kratos identity creation failed (${create.status}): ${(await create.text()).slice(0, 300)}`);
    }
    identityId = ((await create.json()) as { id: string }).id;
    console.log("  ↳ identity created in kratos.");
  }

  // 2. registry row — re-link fossil rows, insert when absent.
  const pool = new Pool({ connectionString: DATABASE_URL });
  try {
    const rolesJson = JSON.stringify(compositeRolesObject(org, roleNames));
    const found = await pool.query(
      `SELECT uuid FROM public.user_profiles WHERE idp_org = $1 AND idp_username = $2 AND deleted_at IS NULL LIMIT 1`,
      [org, username],
    );
    if (found.rows.length > 0) {
      await pool.query(
        `UPDATE public.user_profiles
           SET idp_code = $1, roles = $2::jsonb, idp_is_admin = $3, idp_is_verified = true,
               idp_email_verified = true, email = $4, updated_at = NOW(), version = version + 1
         WHERE uuid = $5`,
        [identityId, rolesJson, roleNames.includes("administrators"), email, found.rows[0].uuid],
      );
      console.log("  ↳ registry row re-linked to the kratos identity (fossil idp_code + roles rewritten).");
    } else {
      const newUuid = crypto.randomUUID();
      const now = new Date();
      const initials = displayName.split(/\s+/).map((w) => w[0]?.toUpperCase() ?? "").join("").slice(0, 2) || "U";
      await pool.query(
        `INSERT INTO public.user_profiles
         (uuid, idp_code, email, display_name, idp_org, idp_username, avatar_color, avatar_initials,
          idp_is_admin, idp_is_verified, idp_email_verified, roles, onboarding_completed,
          created_at, created_by, updated_at, updated_by, version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, true, $10::jsonb, true, $11, $12, $11, $12, 1)`,
        [newUuid, identityId, email, displayName, org, username, "#4f46e5", initials,
         roleNames.includes("administrators"), rolesJson, now, newUuid],
      );
      console.log("  ↳ registry row created in user_profiles.");
    }
  } finally {
    await pool.end();
  }

  console.log(`✅ ${loginId} provisioned — login is now possible on the ory chain.`);
}

main().catch((err) => {
  console.error(`provisioning failed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
