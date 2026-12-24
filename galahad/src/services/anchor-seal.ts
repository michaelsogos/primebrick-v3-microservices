/**
 * Anchor seal primitives — the passphrase-wrapped envelope format of the
 * root anchor (piece 1/11 ratified: keys die exactly when the data dies).
 * Extracted shared because BOTH ceremony kinds need it: genesis seals one
 * fresh root; rotation re-seals EVERY in-window generation with the new
 * passphrase (D9.1). Verification is intrinsic AEAD — no hash/verifier of
 * the passphrase exists anywhere in the platform.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

const ANCHOR_SEAL_VERSION = "anchorseal:v1";

export const sealAnchorWithPassphrase = (passphrase: string, plaintext: Buffer): string => {
  const salt = randomBytes(16);
  const key = scryptSync(passphrase, salt, 32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return `${ANCHOR_SEAL_VERSION}:${salt.toString("base64url")}:${iv.toString("base64url")}:${body.toString("base64url")}`;
};

/** Intrinsic AEAD verification — a wrong passphrase integrity-fails the
 *  GCM tag. No verifier/hash of the passphrase exists anywhere. */
export const openAnchorWithPassphrase = (passphrase: string, blob: string): Buffer | null => {
  const parts = blob.split(":");
  if (parts.length !== 5 || `${parts[0]}:${parts[1]}` !== ANCHOR_SEAL_VERSION) return null;
  const salt = Buffer.from(parts[2], "base64url");
  const iv = Buffer.from(parts[3], "base64url");
  const raw = Buffer.from(parts[4], "base64url");
  if (raw.length < 17) return null;
  const key = scryptSync(passphrase, salt, 32);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]);
  } catch {
    return null;
  }
};
