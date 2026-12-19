import { describe, it, expect } from "vitest";
import { encrypt, decrypt } from "../crypto-helpers.js";

describe("crypto-helpers — AES-256-GCM encrypt/decrypt", () => {
  it("round-trips a string with the correct key", async () => {
    const key = "a".repeat(64); // 32 bytes hex = 64 hex chars
    const plaintext = "JBSWY3DPEHPK3PXP"; // typical base32 TOTP secret
    const ciphertext = await encrypt(plaintext, key);
    // Ciphertext must NOT equal plaintext
    expect(ciphertext).not.toBe(plaintext);
    // Must contain the GCM auth tag + nonce (longer than plaintext)
    expect(ciphertext.length).toBeGreaterThan(plaintext.length);
    // Round-trip
    expect(await decrypt(ciphertext, key)).toBe(plaintext);
  });

  it("decrypts a node:crypto-era payload byte-identically (wire-format continuity)", async () => {
    // Generated with node:crypto createCipheriv("aes-256-gcm") over the exact
    // same key derivation — the shape every TOTP secret at rest in PG carries.
    // If this test ever fails, the storage format drifted and existing
    // secrets became unreadable — a data-loss event, never a refactor.
    const legacyVector =
      "a1b2c3d4e5f60718293a4b5c:a80c5c5cfa63cd5808e6a5e6b0a6c180:9730375b5da40a9c42a4a1458c2ec79a";
    expect(await decrypt(legacyVector, "parity-test-signing-secret")).toBe("JBSWY3DPEHPK3PXP");
  });

  it("round-trips an empty string", async () => {
    const key = "b".repeat(64);
    const plaintext = "";
    const ciphertext = await encrypt(plaintext, key);
    expect(await decrypt(ciphertext, key)).toBe(plaintext);
  });

  it("round-trips a long string (1000 chars)", async () => {
    const key = "c".repeat(64);
    const plaintext = "x".repeat(1000);
    const ciphertext = await encrypt(plaintext, key);
    expect(await decrypt(ciphertext, key)).toBe(plaintext);
  });

  it("produces different ciphertexts for the same plaintext (random nonce)", async () => {
    const key = "d".repeat(64);
    const plaintext = "JBSWY3DPEHPK3PXP";
    const c1 = await encrypt(plaintext, key);
    const c2 = await encrypt(plaintext, key);
    // Random nonce means ciphertexts must differ
    expect(c1).not.toBe(c2);
    // Both decrypt to the same plaintext
    expect(await decrypt(c1, key)).toBe(plaintext);
    expect(await decrypt(c2, key)).toBe(plaintext);
  });

  it("fails to decrypt with the wrong key", async () => {
    const key1 = "e".repeat(64);
    const key2 = "f".repeat(64);
    const plaintext = "JBSWY3DPEHPK3PXP";
    const ciphertext = await encrypt(plaintext, key1);
    // Wrong key must throw (GCM auth tag verification fails)
    await expect(decrypt(ciphertext, key2)).rejects.toThrow();
  });

  it("fails to decrypt tampered ciphertext", async () => {
    const key = "g".repeat(64);
    const plaintext = "JBSWY3DPEHPK3PXP";
    const ciphertext = await encrypt(plaintext, key);
    // Flip the last 4 hex chars
    const suffix = ciphertext.slice(-4);
    const flipped = suffix === "0000" ? "1111" : "0000";
    const tampered = ciphertext.slice(0, -4) + flipped;
    await expect(decrypt(tampered, key)).rejects.toThrow();
  });
});
