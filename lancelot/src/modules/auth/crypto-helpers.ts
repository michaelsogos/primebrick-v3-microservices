/**
 * AES-256-GCM encryption helper for storing sensitive data at rest.
 *
 * Used by MfaService to encrypt TOTP secrets before storing them in PG.
 * The encryption key is derived from `mfa_challenge_signing_secret` (the same
 * secret used to sign MFA challenge JWTs).
 *
 * Format: `<iv_hex>:<auth_tag_hex>:<ciphertext_hex>`
 * - IV: 12 bytes (96 bits) — standard for GCM, randomly generated per encryption
 * - Auth tag: 16 bytes (128 bits) — GCM authentication tag
 * - Ciphertext: variable length
 *
 * All values are hex-encoded for safe storage in a text column.
 *
 * node:crypto dismissal (user directive): Web Crypto `subtle.encrypt` —
 * async by construction, so `encrypt`/`decrypt` are async. WIRE FORMAT IS
 * BYTE-IDENTICAL to the node implementation: Web Crypto appends the auth
 * tag at the END of the ciphertext output (the last 16 bytes), node split
 * it out — the storage format re-splits/re-joins at the boundary, so every
 * secret already at rest in PG decrypts unchanged (parity-verified against
 * node:crypto reference vectors before the swap).
 */

import { sha256Bytes, randomBytes, bytesToHex, hexToBytes } from "../../crypto-utils.js";

/** Derive the 32-byte AES-256 key — SHA-256 of the secret, unchanged semantics. */
function deriveKey(secret: string): Uint8Array {
  return sha256Bytes(secret);
}

async function importKey(keyBytes: Uint8Array): Promise<Awaited<ReturnType<typeof crypto.subtle.importKey>>> {
  return crypto.subtle.importKey("raw", keyBytes.buffer as ArrayBuffer, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

/**
 * Encrypt a plaintext string using AES-256-GCM.
 * Returns `<iv_hex>:<auth_tag_hex>:<ciphertext_hex>` — the exact storage
 * format of the node:crypto era.
 */
export async function encrypt(plaintext: string, secret: string): Promise<string> {
  const key = await importKey(deriveKey(secret));
  const iv = randomBytes(12);
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv.buffer as ArrayBuffer }, key, new TextEncoder().encode(plaintext)),
  );
  // Web Crypto output = ciphertext || authTag (tag = trailing 16 bytes).
  const ciphertext = sealed.slice(0, sealed.length - 16);
  const authTag = sealed.slice(sealed.length - 16);
  return `${bytesToHex(iv)}:${bytesToHex(authTag)}:${bytesToHex(ciphertext)}`;
}

/**
 * Decrypt a string produced by `encrypt()`.
 * Throws if the auth tag doesn't verify (tampering or wrong key).
 */
export async function decrypt(encrypted: string, secret: string): Promise<string> {
  const key = await importKey(deriveKey(secret));
  const parts = encrypted.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted format — expected <iv>:<auth_tag>:<ciphertext>");
  }
  const [ivHex, authTagHex, ciphertextHex] = parts;
  const iv = hexToBytes(ivHex);
  // Reassemble Web Crypto's expected input shape: ciphertext || authTag.
  const ciphertext = hexToBytes(ciphertextHex);
  const authTag = hexToBytes(authTagHex);
  const sealed = new Uint8Array(ciphertext.length + authTag.length);
  sealed.set(ciphertext, 0);
  sealed.set(authTag, ciphertext.length);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv.buffer as ArrayBuffer }, key, sealed);
  return new TextDecoder().decode(plain);
}
