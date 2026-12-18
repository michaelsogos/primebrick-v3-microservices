/**
 * Shamir K-of-N secret sharing over GF(2^8) — pure arithmetic, no I/O.
 *
 * Contract source: feature-field-security-fle.md piece 11 fork(a) ratificata.
 * Shares are generated in KMS-memory for the passphrase custody ceremony and
 * NEVER persisted in cleartext. Security is information-theoretic: fewer
 * than K shares yield nothing — not "harder", impossible.
 *
 * Field arithmetic: GF(256) with primitive polynomial x^8+x^4+x^3+x^2+1
 * (0x11d) and generator 2 — the classic Reed-Solomon field, guaranteeing
 * the multiplicative group cycles through all 255 non-zero elements.
 * Each byte of the secret is shared independently through a random degree
 * (K-1) polynomial whose constant term is the secret byte.
 */

import { randomBytes } from "node:crypto";

/** Typed failure for malformed split/reconstruct inputs. */
export class ShamirError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShamirError";
  }
}

/** A single share: the evaluation point `index` (x-coordinate, 1..255) and
 *  the per-byte polynomial values. The index travels WITH the share so
 *  reconstruction never depends on array position. */
export interface ShamirShare {
  index: number;
  data: Buffer;
}

export interface ShamirSplitOptions {
  /** K — minimum shares needed to reconstruct. */
  threshold: number;
  /** N — total shares minted. */
  shares: number;
}

// ── GF(256) tables — built once at module load ──────────────────────────
const EXP = new Uint8Array(512); // extended to 512 so mul() needs no modulo
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    // multiply by the generator 2 (xtime): shift, reduce by 0x11d on carry
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
    x &= 0xff;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function gfDiv(a: number, b: number): number {
  if (b === 0) throw new ShamirError("division by zero in GF(256)");
  if (a === 0) return 0;
  return EXP[(LOG[a] - LOG[b] + 255) % 255];
}

/** Horner evaluation of the polynomial with coefficients `coeffs` at `x`. */
function gfEval(coeffs: Uint8Array, x: number): number {
  let y = 0;
  for (let i = coeffs.length - 1; i >= 0; i--) {
    y = gfMul(y, x) ^ coeffs[i];
  }
  return y;
}

/** Split a secret byte string into N shares requiring K to reconstruct.
 *  Random coefficients every time — splitting the same secret twice never
 *  yields the same shares. */
export function shamirSplit(secret: Buffer, options: ShamirSplitOptions): ShamirShare[] {
  const { threshold, shares } = options;
  if (!Number.isInteger(threshold) || threshold < 1) {
    throw new ShamirError("threshold must be a positive integer");
  }
  if (!Number.isInteger(shares) || shares < 2) {
    throw new ShamirError("shares must be an integer >= 2 — a single share would be the secret itself");
  }
  if (threshold > shares) {
    throw new ShamirError("threshold cannot exceed the share count");
  }
  if (shares > 255) {
    throw new ShamirError("GF(256) supports at most 255 distinct evaluation points");
  }
  if (secret.length === 0) {
    throw new ShamirError("cannot share an empty secret");
  }

  const out: ShamirShare[] = [];
  for (let x = 1; x <= shares; x++) {
    out.push({ index: x, data: Buffer.alloc(secret.length) });
  }

  for (let bytePos = 0; bytePos < secret.length; bytePos++) {
    // degree K-1 polynomial: constant term is the secret byte, the rest
    // is fresh entropy — this is what makes fewer-than-K information-void.
    const coeffs = new Uint8Array(threshold);
    coeffs[0] = secret[bytePos];
    const randomness = randomBytes(threshold - 1);
    for (let c = 1; c < threshold; c++) coeffs[c] = randomness[c - 1];
    for (const share of out) {
      share.data[bytePos] = gfEval(coeffs, share.index);
    }
  }
  return out;
}

/** Reconstruct the secret from K or more shares. Position-independent:
 *  each share carries its own x-coordinate. Fewer than K shares can never
 *  yield the secret — with inconsistent input this throws; mathematically
 *  underdetermined input yields garbage, never plaintext. */
export function shamirReconstruct(shares: ShamirShare[]): Buffer {
  if (shares.length === 0) {
    throw new ShamirError("cannot reconstruct from zero shares");
  }
  const length = shares[0].data.length;
  const seen = new Set<number>();
  for (const share of shares) {
    if (!(share.data instanceof Buffer) || share.data.length !== length) {
      throw new ShamirError("inconsistent share lengths — shares of one secret are same-length by construction");
    }
    if (share.index < 1 || share.index > 255) {
      throw new ShamirError("share index out of GF(256) evaluation range");
    }
    if (seen.has(share.index)) {
      throw new ShamirError("duplicate share index — the same share twice is still one share");
    }
    seen.add(share.index);
  }

  const secret = Buffer.alloc(length);
  for (let bytePos = 0; bytePos < length; bytePos++) {
    // Lagrange interpolation at x = 0:
    //   secret = Σ y_s · Π_{t≠s} x_t / (x_s + x_t)     (−x = x in GF(2ⁿ))
    let value = 0;
    for (const s of shares) {
      let basis = 1;
      for (const t of shares) {
        if (t.index === s.index) continue;
        basis = gfMul(basis, gfDiv(t.index, s.index ^ t.index));
      }
      value ^= gfMul(s.data[bytePos], basis);
    }
    secret[bytePos] = value;
  }
  return secret;
}
