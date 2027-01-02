/**
 * mfa-vault-deposit.spec.ts — W3.5-D result contract: the server-side deposit
 * of MFA recovery codes into the user's zero-knowledge vault at enrollment
 * finish. LIVE-STACK spec, same discipline as admin-mfa-reset-ory.spec.ts.
 *
 * THE END-USER RESULTS under contract:
 *
 *  enrollment finish → se il vault e' attivato, i codici di recupero sono
 *  cifrati dal server con la rsa_pubkey dell'utente (zero-knowledge intatto:
 *  il server cifra PER l'utente, mai puo' decifrare) e depositati come entry
 *  nel vault personale → l'utente li ritrova sempre, decifrabili SOLO con la
 *  propria chiave privata → i codici decifrati dal vault FUNZIONANO davvero
 *  come secondo fattore → chi non ha il vault attivato non perde nulla (UX
 *  invariata, codici mostrati una volta) → la ri-iscrizione rinnova il
 *  deposito e pensiona il precedente.
 *
 * Legs:
 *  1. victim (vault attivato, keypair fabricata) completa l'enrollment TOTP —
 *     i codici arrivano sul wire come sempre.
 *  2. PG: esattamente una riga vault.entries owner+type=mfa_recovery, scope
 *     personal, cek_envelope con discriminante rsa1:, revision 1.
 *  3. DECIFRATURA con la privkey nella spec: unwrap CEK (RSA-OAEP-SHA256),
 *     AES-256-GCM open, documento JSON — i codici decifrati sono ESATTAMENTE
 *     quelli del wire. Questa e' la prova end-user: il vault contiene davvero
 *     i codici, leggibili solo dal proprietario.
 *  4. verita' ultima: un codice DECIFRATO DAL VAULT entra come secondo
 *     fattore di un login fresco — la carta nel vault apre davvero la porta.
 *  5. controllo negativo: utente SENZA vault attivato — enrollment success,
 *     zero righe vault, zero errori (UX invariata per costruzione).
 *  6. rotazione: rimozione fattore + ri-enrollment — la vecchia riga rsa1 e'
 *     soft-deleted, esattamente una riga corrente, decifra ai codici NUOVI.
 *
 * Non-destructive doctrine: RUN-unique artifacts, teardown deletes kratos
 * identities + rows created by this run; the platform admin row untouched.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { newUuidV7 } from "@primebrick/dal-pg";
import {
  createHmac,
  generateKeyPairSync,
  privateDecrypt,
  createDecipheriv,
  randomBytes,
  constants as cryptoConstants,
} from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:5173";
const KRATOS_ADMIN = process.env.SPEC_KRATOS_ADMIN ?? "http://localhost:4434";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const RUN = Date.now().toString(36);
const PASSWORD = "W35D-Probe-Password-123!";

let serverReachable = false;
let org = "";

const createdIdentityIds: string[] = [];
const createdProfileUuids: string[] = [];
const createdUserKeyUuids: string[] = [];

// ─── totp machinery (byte-faithful from admin-mfa-reset-ory.spec.ts) ────────

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = input.replace(/=+$/, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const c of clean) {
    const idx = alphabet.indexOf(c);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totpCode(secretBase32: string, whenMs: number = Date.now()): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(whenMs / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

// ─── vault crypto oracle — the spec IS the future browser, byte-exact ───────

/** Unwrap the CEK from an rsa1: envelope with the user's RSA private key. */
function unwrapCekRsa1(cekEnvelope: string, privateKeyPem: string): Buffer {
  expect(cekEnvelope.startsWith("rsa1:")).toBe(true);
  const wrapped = Buffer.from(cekEnvelope.slice("rsa1:".length), "base64");
  return privateDecrypt(
    {
      key: privateKeyPem,
      padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha256",
    },
    wrapped,
  );
}

/** Open a v1: ciphertext — layout iv(12) ‖ ct ‖ tag(16), AES-256-GCM. */
function openVaultCiphertext(ciphertext: string, cek: Buffer): unknown {
  expect(ciphertext.startsWith("v1:")).toBe(true);
  const blob = Buffer.from(ciphertext.slice("v1:".length), "base64");
  const iv = blob.subarray(0, 12);
  const tag = blob.subarray(blob.length - 16);
  const ct = blob.subarray(12, blob.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", cek, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  return extJsonParse(plain);
}

// ─── stack choreography (byte-faithful from admin-mfa-reset-ory.spec.ts) ────

async function kratosAdmin(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${KRATOS_ADMIN}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
}

async function createFixtureUser(
  username: string,
  password: string,
  rolesJson: string,
): Promise<{ identityId: string; profileUuid: string }> {
  const loginId = `${org}:${username}`;
  const createRes = await kratosAdmin("/identities", {
    method: "POST",
    body: extJsonStringify({
      schema_id: "default",
      traits: {
        login_id: loginId,
        email: `${username}@e2e.local`,
        org_code: org,
        name: { first: username, last: "" },
      },
      credentials: { password: { config: { password } } },
    }),
  });
  if (createRes.status !== 201) throw new Error(`fixture kratos creation failed: ${createRes.status}`);
  const identityId = ((await createRes.text().then((t) => extJsonParse(t))) as { id: string }).id;
  createdIdentityIds.push(identityId);

  const profileUuid = newUuidV7();
  await pool.query(
    `INSERT INTO public.user_profiles
       (uuid, idp_code, email, display_name, idp_org, idp_username, avatar_color, avatar_initials,
        idp_is_admin, idp_is_verified, idp_email_verified, roles, last_synced_at,
        created_at, created_by, updated_at, updated_by, version,
        auth_method_enforcer_dismissed, onboarding_completed)
     VALUES ($1,$2,$3,$4,$5,$6,'#4f46e5','TU',false,true,true,$7::jsonb,NOW(),NOW(),'w35d-spec',NOW(),'w35d-spec',1,true,true)`,
    [profileUuid, identityId, `${username}@e2e.local`, username, org, username, rolesJson],
  );
  createdProfileUuids.push(profileUuid);
  return { identityId, profileUuid };
}

function parseSetCookies(cookies: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const header of cookies) {
    const [pair] = header.split(";");
    const idx = pair.indexOf("=");
    out[pair.slice(0, idx).trim()] = pair.slice(idx + 1);
  }
  return out;
}

function cookieHeaderOf(cookies: string[]): string {
  const parsed = parseSetCookies(cookies);
  return Object.entries(parsed).map(([k, v]) => `${k}=${v}`).join("; ");
}

async function loginUser(username: string, password: string): Promise<{ status: number; cookies: string[]; body: any }> {
  const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: extJsonStringify({ username, password }),
  });
  const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const body = await res.text().then((t) => extJsonParse(t)).catch(() => null);
  return { status: res.status, cookies, body };
}

/** Login then complete the second factor when mandated — the full chain. The
 *  `code` may be a TOTP OR a recovery code: kratos discriminates lookup_secret
 *  natively (W3.5-C leg 9 precedent). */
async function loginWithSecondFactor(username: string, code: string): Promise<{ status: number; cookies: string[]; body: any }> {
  const login = await loginUser(username, PASSWORD);
  if (!login.body?.mfa_required) return login;
  const factors = login.body?.available_factors ?? [];
  const verify = await fetch(`${BASE_URL}/api/v1/auth/mfa/verify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: extJsonStringify({
      mfa_challenge_token: login.body.mfa_challenge_token,
      factor_id: factors[0]?.factor_id,
      code,
    }),
  });
  const cookies = typeof verify.headers.getSetCookie === "function" ? verify.headers.getSetCookie() : [];
  const body = await verify.text().then((t) => extJsonParse(t)).catch(() => null);
  return { status: verify.status, cookies, body };
}

async function authedPost(cookieHeader: string, path: string, body: unknown, extraHeaders?: Record<string, string>): Promise<{ status: number; body: any }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { cookie: cookieHeader, "content-type": "application/json", ...(extraHeaders ?? {}) },
    body: extJsonStringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? extJsonParse(text) : null };
}

async function authedGet(cookieHeader: string, path: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${BASE_URL}${path}`, { headers: { cookie: cookieHeader } });
  const text = await res.text();
  return { status: res.status, body: text ? extJsonParse(text) : null };
}

async function authedDelete(cookieHeader: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "DELETE",
    headers: { cookie: cookieHeader, "content-type": "application/json" },
    body: body === undefined ? undefined : extJsonStringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? extJsonParse(text) : null };
}

async function playTotpEnrollment(cookie: string): Promise<{ secret: string; codes: string[] }> {
  const begin = await authedPost(cookie, "/api/v1/auth/mfa/enroll/begin", { current_password: PASSWORD });
  expect(begin.status).toBe(200);
  const codes: string[] = begin.body.recovery_codes ?? [];
  const finish = await authedPost(cookie, "/api/v1/auth/mfa/enroll/finish", {
    enrollment_token: begin.body.enrollment_token,
    passcode: totpCode(begin.body.secret),
    recovery_echo: codes[0],
  });
  expect(finish.status).toBe(200);
  return { secret: begin.body.secret, codes };
}

/** Vault rows for one owner — the spec queries the physical truth directly. */
async function vaultEntriesOf(ownerUserUuid: string): Promise<Array<Record<string, unknown>>> {
  const rows = await pool.query(
    `SELECT uuid, owner_user_uuid, scope, entry_type, ciphertext, cek_envelope, entry_revision, deleted_at
       FROM vault.entries WHERE owner_user_uuid = $1 ORDER BY created_at`,
    [ownerUserUuid],
  );
  return rows.rows;
}

// ─── shared journey state — the legs are ONE continuous story ──────────────

const victim = {
  username: `w35dv${RUN}`,
  identityId: "",
  profileUuid: "",
  cookie: "",
  secret: "",
  wireCodes: [] as string[],
  rsaPubkeyB64: "",
  rsaPrivkeyPem: "",
};
const plainUser = { username: `w35dp${RUN}`, profileUuid: "", cookie: "", secret: "" };

beforeAll(async () => {
  // anti-vacuity guard: the probe runs in seconds, the brick boot takes
  // minutes — wait for the public config plane before declaring reachability.
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/v1/auth/config`, { signal: AbortSignal.timeout(3000) });
      if (res.status === 200) {
        serverReachable = true;
        break;
      }
    } catch {
      // not yet — keep polling
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (!serverReachable) return;

  const orgRow = await pool.query(`SELECT idp_org FROM public.user_profiles WHERE idp_username = 'admin' LIMIT 1`);
  org = orgRow.rows[0]?.idp_org ?? "acme";

  const roles = extJsonStringify([{ name: "test-role", display_name: "test-role", owner: org }]);

  // victim — the vault-activated user. The keypair is fabricated here exactly
  // as the future browser ceremony will: RSA-4096, the public half exported
  // as base64 SPKI-DER (the contract pinned in the W3.5-D TIC closure), the
  // private half NEVER leaving the owner's hands — in production it rests
  // wrapped inside rsa_privkey_envelope; in this spec it stays in memory.
  const v = await createFixtureUser(victim.username, PASSWORD, roles);
  victim.identityId = v.identityId;
  victim.profileUuid = v.profileUuid;

  const keypair = generateKeyPairSync("rsa", { modulusLength: 4096 });
  victim.rsaPubkeyB64 = keypair.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  victim.rsaPrivkeyPem = keypair.privateKey.export({ format: "pem", type: "pkcs8" }).toString();

  // the activation row — the server-visible half of the vault ceremony:
  // opaque envelopes stand in for the browser-wrapped material (the server
  // never inspects them), rsa_pubkey in plaintext BY DESIGN.
  const userKeyUuid = newUuidV7();
  await pool.query(
    `INSERT INTO vault.user_keys
       (uuid, user_uuid, owner_username, argon2_salt, argon2_params, password_envelope,
        rsa_pubkey, rsa_privkey_envelope, key_version, status,
        created_at, created_by, updated_at, updated_by, version)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,'active',NOW(),'w35d-spec',NOW(),'w35d-spec',1)`,
    [
      userKeyUuid,
      victim.profileUuid,
      victim.username,
      randomBytes(16).toString("base64"),
      extJsonStringify({ m: 65536, t: 3, p: 4, v: 1 }),
      randomBytes(48).toString("base64"),
      victim.rsaPubkeyB64,
      randomBytes(256).toString("base64"),
    ],
  );
  createdUserKeyUuids.push(userKeyUuid);

  // plainUser — the control: NO vault activation.
  const p = await createFixtureUser(plainUser.username, PASSWORD, roles);
  plainUser.profileUuid = p.profileUuid;

  // both users logged in, sessions stashed for the journey.
  const victimLogin = await loginUser(victim.username, PASSWORD);
  expect(victimLogin.status).toBe(200);
  victim.cookie = cookieHeaderOf(victimLogin.cookies);
  const plainLogin = await loginUser(plainUser.username, PASSWORD);
  expect(plainLogin.status).toBe(200);
  plainUser.cookie = cookieHeaderOf(plainLogin.cookies);
}, 150000);

afterAll(async () => {
  if (serverReachable) {
    for (const id of createdIdentityIds) await kratosAdmin(`/identities/${id}`, { method: "DELETE" }).catch(() => undefined);
    for (const u of createdUserKeyUuids) {
      await pool.query(`DELETE FROM vault.user_keys WHERE uuid = $1`, [u]).catch(() => undefined);
    }
    for (const u of createdProfileUuids) {
      await pool.query(`DELETE FROM vault.entries WHERE owner_user_uuid = $1`, [u]).catch(() => undefined);
      await pool.query(`DELETE FROM public.user_mfa_factors WHERE user_profile_uuid = $1`, [u]).catch(() => undefined);
      await pool.query(`DELETE FROM public.user_profiles WHERE uuid = $1`, [u]).catch(() => undefined);
    }
  }
  await pool.end();
}, 60_000);

describe("W3.5-D — vault deposit of MFA recovery codes", () => {
  it("leg 1 — the vault-activated user completes the TOTP enrollment", async () => {
    if (!serverReachable) return;
    const played = await playTotpEnrollment(victim.cookie);
    victim.secret = played.secret;
    victim.wireCodes = played.codes;
    expect(victim.wireCodes.length).toBeGreaterThanOrEqual(4);
  }, 90_000);

  it("leg 2 — exactly one rsa1: deposit row landed in the victim's vault", async () => {
    if (!serverReachable) return;
    const rows = await vaultEntriesOf(victim.profileUuid);
    expect(rows.length).toBe(1);
    const row = rows[0];
    expect(row.entry_type).toBe("mfa_recovery");
    expect(row.scope).toBe("personal");
    expect(String(row.cek_envelope).startsWith("rsa1:")).toBe(true);
    expect(Number(row.entry_revision)).toBe(1);
    expect(row.deleted_at).toBeNull();
  }, 30_000);

  it("leg 3 — decryption with the private key yields exactly the wire codes", async () => {
    if (!serverReachable) return;
    const rows = await vaultEntriesOf(victim.profileUuid);
    expect(rows.length).toBe(1);
    const cek = unwrapCekRsa1(String(rows[0].cek_envelope), victim.rsaPrivkeyPem);
    expect(cek.length).toBe(32);
    const document = openVaultCiphertext(String(rows[0].ciphertext), cek) as {
      v: number;
      name: string;
      codes: string[];
      generated_at: string;
      source: string;
    };
    expect(Number(document.v)).toBe(1);
    expect(document.source).toBe("mfa_enrollment");
    expect(typeof document.generated_at).toBe("string");
    expect([...document.codes].sort()).toEqual([...victim.wireCodes].sort());
  }, 30_000);

  it("leg 4 — a code decrypted FROM THE VAULT opens a fresh login", async () => {
    if (!serverReachable) return;
    const rows = await vaultEntriesOf(victim.profileUuid);
    const cek = unwrapCekRsa1(String(rows[0].cek_envelope), victim.rsaPrivkeyPem);
    const document = openVaultCiphertext(String(rows[0].ciphertext), cek) as { codes: string[] };
    // the last code of the batch — the first was echoed in the custody
    // ceremony (echo is not consumptive, but the inverse order keeps the
    // story honest: an untouched code proves the vault copy is the live one).
    const vaultCode = document.codes[document.codes.length - 1];
    const fresh = await loginWithSecondFactor(victim.username, vaultCode);
    expect(fresh.status).toBe(200);
    expect(fresh.body?.mfa_required).toBeFalsy();
  }, 90_000);

  it("leg 5 — the non-activated user enrolls untouched: success, zero rows", async () => {
    if (!serverReachable) return;
    const played = await playTotpEnrollment(plainUser.cookie);
    plainUser.secret = played.secret;
    expect(played.codes.length).toBeGreaterThanOrEqual(4);
    const rows = await vaultEntriesOf(plainUser.profileUuid);
    expect(rows.length).toBe(0);
  }, 90_000);

  it("leg 6 — rotation: re-enrollment retires the old deposit, exactly one current row holds the new codes", async () => {
    if (!serverReachable) return;
    // factor removal — the lost-device-replacement journey (password + live
    // second-factor proof, ratifica A precedent of mfa-passkey-ory.spec.ts).
    const factors = await authedGet(victim.cookie, "/api/v1/auth/mfa/factors");
    expect(factors.status).toBe(200);
    const rows0 = Array.isArray(factors.body) ? factors.body : (factors.body?.factors ?? factors.body?.data ?? []);
    expect(rows0.length).toBeGreaterThanOrEqual(1);
    const factorId = rows0[0].uuid ?? rows0[0].id;
    const del = await authedDelete(victim.cookie, `/api/v1/auth/mfa/factors/${factorId}`, {
      current_password: PASSWORD,
      passcode: totpCode(victim.secret),
    });
    expect(del.status).toBeLessThan(300);

    // re-enrollment on the "new phone" — a fresh batch of recovery codes.
    const replayed = await playTotpEnrollment(victim.cookie);
    expect(replayed.codes.length).toBeGreaterThanOrEqual(4);
    expect([...replayed.codes].sort()).not.toEqual([...victim.wireCodes].sort());

    // the rotation contract: the old machine-lineage row is soft-deleted,
    // exactly one current row exists and it decrypts to the NEW codes.
    const all = await vaultEntriesOf(victim.profileUuid);
    const rsaRows = all.filter((r) => String(r.cek_envelope).startsWith("rsa1:"));
    const current = rsaRows.filter((r) => r.deleted_at === null);
    const retired = rsaRows.filter((r) => r.deleted_at !== null);
    expect(current.length).toBe(1);
    expect(retired.length).toBeGreaterThanOrEqual(1);

    const cek = unwrapCekRsa1(String(current[0].cek_envelope), victim.rsaPrivkeyPem);
    const document = openVaultCiphertext(String(current[0].ciphertext), cek) as { codes: string[] };
    expect([...document.codes].sort()).toEqual([...replayed.codes].sort());
    victim.secret = replayed.secret;
    victim.wireCodes = replayed.codes;
  }, 120_000);
});
