/**
 * crypto-utils — the node:crypto dismissal surface (user directive: moving to
 * bun means dropping node for good). Web-standard primitives where they exist
 * (crypto.getRandomValues / crypto.randomUUID / subtle), `Bun.CryptoHasher`
 * for sync hash/HMAC — empirically parity-verified against node:crypto
 * reference values (sha256 hash, sha256/sha1 HMAC, raw digest bytes).
 *
 * `Bun` is typed structurally — the same runtime-agnostic pattern as the
 * SDK's api-key-hash.ts — so no type-only dependency on bun-types is added.
 */

interface BunCryptoHasher {
  update(data: string | Uint8Array): BunCryptoHasher;
  digest(): Uint8Array;
  digest(encoding: "hex" | "base64" | "base64url"): string;
}
interface BunLike {
  CryptoHasher?: new (algo: string, key?: string | Uint8Array) => BunCryptoHasher;
}
const bunRef = (globalThis as { Bun?: BunLike }).Bun;

function requireHasher(algo: string, key?: string | Uint8Array): BunCryptoHasher {
  if (!bunRef?.CryptoHasher) {
    // Honest boot-time failure: lancelot runs on bun by construction — a
    // runtime without CryptoHasher is a deployment anomaly, never silently
    // degraded.
    throw new Error("Bun.CryptoHasher unavailable — lancelot requires the bun runtime");
  }
  return new bunRef.CryptoHasher(algo, key);
}

// ── byte-level helpers (Buffer dismissal) ─────────────────────────────────

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | (b === undefined ? 0 : b >> 4)];
    out += b === undefined ? "=" : B64[((b & 15) << 2) | (c === undefined ? 0 : c >> 6)];
    out += c === undefined ? "=" : B64[c & 63];
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  const lookup = new Map<string, number>();
  for (let i = 0; i < 64; i++) lookup.set(B64[i], i);
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = lookup.get(clean[i]) ?? 0;
    const c1 = lookup.get(clean[i + 1]) ?? 0;
    const c2 = i + 2 < clean.length ? (lookup.get(clean[i + 2]) ?? 0) : undefined;
    const c3 = i + 3 < clean.length ? (lookup.get(clean[i + 3]) ?? 0) : undefined;
    out.push((c0 << 2) | (c1 >> 4));
    if (c2 !== undefined) out.push(((c1 & 15) << 4) | (c2 >> 2));
    if (c3 !== undefined && c2 !== undefined) out.push(((c2 & 3) << 6) | c3);
  }
  return new Uint8Array(out);
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function stringToBase64Url(text: string): string {
  return bytesToBase64Url(new TextEncoder().encode(text));
}

export function base64UrlToString(b64url: string): string {
  return new TextDecoder().decode(base64ToBytes(b64url));
}

// ── randomness (node:crypto randomBytes/randomInt dismissal) ──────────────

export function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function randomHex(length: number): string {
  return bytesToHex(randomBytes(length));
}

export function randomBase64Url(length: number): string {
  return bytesToBase64Url(randomBytes(length));
}

/** Uniform integer in [min, max) — same semantics as node:crypto randomInt. */
export function randomInt(min: number, maxExclusive: number): number {
  const range = maxExclusive - min;
  const bits = Math.ceil(Math.log2(range));
  const bytesNeeded = Math.ceil(bits / 8);
  const maxValid = Math.floor(256 ** bytesNeeded / range) * range;
  for (;;) {
    const raw = randomBytes(bytesNeeded);
    let value = 0;
    for (const b of raw) value = value * 256 + b;
    if (value < maxValid) return min + (value % range);
  }
}

// ── sync hash / HMAC (Bun.CryptoHasher, parity-verified) ──────────────────

export function sha256Hex(data: string | Uint8Array): string {
  return requireHasher("sha256").update(data).digest("hex");
}

export function sha256Base64Url(data: string | Uint8Array): string {
  return requireHasher("sha256").update(data).digest("base64url");
}

export function sha256Bytes(data: string | Uint8Array): Uint8Array {
  return requireHasher("sha256").update(data).digest();
}

export function hmacSha256Hex(key: string | Uint8Array, data: string | Uint8Array): string {
  return requireHasher("sha256", key).update(data).digest("hex");
}

export function hmacSha1Bytes(key: string | Uint8Array, data: Uint8Array): Uint8Array {
  return requireHasher("sha1", key).update(data).digest();
}
