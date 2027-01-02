/**
 * vault-deposit — W3.5-D: server-side deposit of MFA recovery codes into the
 * user's zero-knowledge vault (ratified design: iam-casdoor-retirement P1 +
 * W3.5-D TIC closure — the byte formats are DEFINED here because the browser
 * client does not exist yet; this module is the contract's reference
 * implementation).
 *
 * ZERO-KNOWLEDGE INVARIANT: the server encrypts FOR the user and can NEVER
 * decrypt. RSA-OAEP is one-way by construction — wrapping needs only the
 * public key (plaintext in vault.user_keys BY DESIGN); unwrapping needs the
 * private key, which rests wrapped inside rsa_privkey_envelope and is opened
 * exclusively inside the user's browser. Nothing here ever reads key
 * material in open form.
 *
 * BYTE CONTRACT (pinned in the TIC closure — the future browser client must
 * reproduce these exactly):
 *   rsa_pubkey   = base64 SPKI-DER of an RSA-4096 key (importKey "spki")
 *   cek_envelope = "rsa1:" + base64(RSA-OAEP-SHA256(CEK))   — machine lineage
 *                  ("sk1:" reserved for the browser UK wrap)
 *   ciphertext   = "v1:" + base64(iv(12) ‖ ct ‖ tag(16))    — AES-256-GCM
 *   document     = JSON { v:1, name, codes[], generated_at, source }
 *
 * ROTATION: re-enrollment regenerates the recovery codes cryptographically —
 * the old batch is dead paper. The deposit retires (soft-delete) ONLY the
 * machine-lineage rows (rsa1:) of type mfa_recovery owned by the user; a copy
 * the user made for themselves would be sk1:-wrapped and is never touched.
 *
 * FAILURE IS NON-FATAL BY DESIGN: the custody ceremony already forced the
 * user to retype one code — the physical copy exists. The vault deposit is a
 * redundant convenience copy; a deposit failure must never fail the
 * enrollment. The error is logged loud, never thrown.
 */
import { extJsonStringify, logger } from "@primebrick/sdk";

const VAULT_DOCUMENT_NAME = "MFA recovery codes";
const ENTRY_TYPE_MFA_RECOVERY = "mfa_recovery";
const RSA1_PREFIX = "rsa1:";
const CIPHER_V1_PREFIX = "v1:";

function b64(buf: ArrayBuffer | Uint8Array): string {
  return Buffer.from(buf as Uint8Array).toString("base64");
}

/** Seal the recovery-codes document and wrap the content key for the user's
 *  RSA public key. Pure crypto, zero I/O — webcrypto semantics, reproducible
 *  byte-exact in the browser (subtle is the same machine there). */
export async function sealRecoveryCodesDocument(
  rsaPubkeyB64: string,
  recoveryCodes: string[],
): Promise<{ ciphertext: string; cek_envelope: string }> {
  const subtle = globalThis.crypto.subtle;
  const spkiDer = Buffer.from(rsaPubkeyB64, "base64");
  const rsaPub = await subtle.importKey(
    "spki",
    spkiDer,
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"],
  );

  // per-entry content key — 32 random bytes, the CEK of the vault data model.
  const cekBytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const cek = await subtle.importKey("raw", cekBytes, { name: "AES-GCM" }, false, ["encrypt"]);

  // plain JSON, deliberately NOT ext-json: the sealed document is a
  // self-contained opaque payload (never a platform wire shape) and carries
  // no bigint-class fields — the future browser client parses it with the
  // plainest codec on earth, zero library coupling.
  const document = extJsonStringify({
    v: 1,
    name: VAULT_DOCUMENT_NAME,
    codes: recoveryCodes,
    generated_at: new Date().toISOString(),
    source: "mfa_enrollment",
  });
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(
    await subtle.encrypt({ name: "AES-GCM", iv }, cek, new TextEncoder().encode(document)),
  );
  // webcrypto appends the 16-byte tag to the ciphertext — the v1 layout
  // iv(12) ‖ ct ‖ tag(16) is just the concatenation.
  const blob = Buffer.concat([Buffer.from(iv), Buffer.from(sealed)]);

  const wrappedCek = await subtle.encrypt({ name: "RSA-OAEP" }, rsaPub, cekBytes);

  return {
    ciphertext: `${CIPHER_V1_PREFIX}${b64(blob)}`,
    cek_envelope: `${RSA1_PREFIX}${b64(wrappedCek)}`,
  };
}

export interface VaultDepositPorts {
  /** read the user's activation row (null when the vault was never activated) */
  findActiveUserKey(userUuid: string): Promise<{ rsa_pubkey: string } | null>;
  /** soft-delete the machine-lineage rows being retired by this rotation */
  retireMachineRows(userUuid: string): Promise<number>;
  /** insert the fresh deposit row */
  insertEntry(row: {
    owner_user_uuid: string;
    scope: string;
    entry_type: string;
    ciphertext: string;
    cek_envelope: string;
    entry_revision: number;
  }): Promise<void>;
}

/** The deposit ceremony. Returns true when a deposit landed, false when the
 *  user has no active vault (the silently-skip case — UX unchanged). THROWS
 *  NEVER: crypto/db failures are logged and degrade to false — the enrollment
 *  must complete regardless (the custody echo already forced the paper copy). */
export async function depositRecoveryCodes(
  ports: VaultDepositPorts,
  userUuid: string,
  recoveryCodes: string[],
): Promise<boolean> {
  try {
    const userKey = await ports.findActiveUserKey(userUuid);
    if (!userKey) return false;

    const { ciphertext, cek_envelope } = await sealRecoveryCodesDocument(userKey.rsa_pubkey, recoveryCodes);

    await ports.retireMachineRows(userUuid);
    await ports.insertEntry({
      owner_user_uuid: userUuid,
      scope: "personal",
      entry_type: ENTRY_TYPE_MFA_RECOVERY,
      ciphertext,
      cek_envelope,
      entry_revision: 1,
    });
    return true;
  } catch (err) {
    logger.error("vault recovery-codes deposit failed — enrollment unaffected (custody copy exists)", {
      user_uuid: userUuid,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
