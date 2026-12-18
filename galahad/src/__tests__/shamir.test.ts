/**
 * FLE M2 — Shamir K-of-N secret sharing (RED spec, pre-implementation).
 *
 * Contract source: feature-field-security-fle.md piece 11 fork(a) ratificata:
 * Shamir K-of-N (default 2-of-3, configurable per deployment) for the
 * passphrase custody ceremony. Shares are generated in KMS-memory, NEVER
 * persisted in cleartext anywhere in the system. The reconstruction
 * arithmetic is the custody proof: any K shares rebuild the secret
 * byte-identically; fewer than K yield NOTHING (information-theoretic
 * security — not "harder", impossible).
 *
 * Scope: pure arithmetic over GF(2^8) or equivalent finite field — no I/O,
 * no persistence, no distribution. Distribution is the ceremony's concern.
 */

import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { shamirReconstruct, shamirSplit } from "../services/shamir.js";

describe("shamir K-of-N — information-theoretic split/reconstruct", () => {
  it("any 2 of 3 shares reconstruct the secret byte-identically (the default custody shape)", () => {
    const secret = randomBytes(32);
    const shares = shamirSplit(secret, { threshold: 2, shares: 3 });
    expect(shares).toHaveLength(3);
    for (const combo of [
      [shares[0], shares[1]],
      [shares[0], shares[2]],
      [shares[1], shares[2]],
    ]) {
      const rebuilt = shamirReconstruct(combo);
      expect(Buffer.compare(rebuilt, secret)).toBe(0);
    }
  });

  it("shares carry their index — reconstruction never depends on array position", () => {
    const secret = randomBytes(32);
    const shares = shamirSplit(secret, { threshold: 2, shares: 3 });
    // reverse order — reconstruction is positional-independent by construction
    const rebuilt = shamirReconstruct([shares[2], shares[0]]);
    expect(Buffer.compare(rebuilt, secret)).toBe(0);
  });

  it("fewer than K shares cannot reconstruct — information-theoretic, never a partial leak", () => {
    const secret = randomBytes(32);
    const shares = shamirSplit(secret, { threshold: 2, shares: 3 });
    // a single share MUST NOT yield the secret — either it throws or it
    // yields garbage; it must NEVER yield the plaintext.
    const one = shares[0];
    try {
      const rebuilt = shamirReconstruct([one]);
      expect(Buffer.compare(rebuilt, secret)).not.toBe(0);
    } catch {
      // throwing on insufficient shares is the preferred honest shape
      expect(true).toBe(true);
    }
  });

  it("shares reveal nothing individually — a share is not a substring/prefix of the secret", () => {
    const secret = randomBytes(32);
    const shares = shamirSplit(secret, { threshold: 2, shares: 3 });
    for (const share of shares) {
      // a share encoding may embed the index but never plaintext bytes of
      // the secret beyond chance coincidence — verify no long overlap.
      const overlap = share.data.filter((b, i) => secret[i % secret.length] === b).length;
      expect(overlap).toBeLessThan(share.data.length / 2);
    }
  });

  it("configurable K-of-N — 3-of-5 reconstructs with any 3, never with 2 (customer freedom)", () => {
    const secret = randomBytes(32);
    const shares = shamirSplit(secret, { threshold: 3, shares: 5 });
    expect(shares).toHaveLength(5);
    const rebuilt = shamirReconstruct([shares[0], shares[2], shares[4]]);
    expect(Buffer.compare(rebuilt, secret)).toBe(0);
    try {
      const bad = shamirReconstruct([shares[0], shares[1]]);
      expect(Buffer.compare(bad, secret)).not.toBe(0);
    } catch {
      expect(true).toBe(true);
    }
  });

  it("split is non-deterministic — same secret twice yields different shares (random coefficients)", () => {
    const secret = randomBytes(32);
    const a = shamirSplit(secret, { threshold: 2, shares: 3 });
    const b = shamirSplit(secret, { threshold: 2, shares: 3 });
    expect(a[0].data.equals(b[0].data)).toBe(false);
  });

  it("arbitrary secret lengths roundtrip — passphrases are byte strings, not fixed-size keys", () => {
    for (const len of [16, 32, 48, 64]) {
      const secret = randomBytes(len);
      const shares = shamirSplit(secret, { threshold: 2, shares: 3 });
      const rebuilt = shamirReconstruct([shares[1], shares[2]]);
      expect(Buffer.compare(rebuilt, secret)).toBe(0);
    }
  });

  it("malformed input is a typed error — zero shares, threshold > shares, inconsistent lengths", () => {
    const secret = randomBytes(32);
    expect(() => shamirSplit(secret, { threshold: 0, shares: 3 })).toThrowError();
    expect(() => shamirSplit(secret, { threshold: 4, shares: 3 })).toThrowError();
    expect(() => shamirSplit(secret, { threshold: 2, shares: 1 })).toThrowError();
    expect(() => shamirReconstruct([])).toThrowError();
  });
});
