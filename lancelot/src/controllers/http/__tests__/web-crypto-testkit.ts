/**
 * web-crypto-testkit — dual-runtime (vitest-node AND bun) replacements for
 * the node:crypto surface the live specs used. Web standard only:
 * crypto.getRandomValues / crypto.subtle exist in BOTH runtimes — the spec
 * files never reach for node's compatibility surface (B2 doctrine, R.36).
 */

export function randomBytesWeb(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function bytesToBase64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** Sync hex randomness — drop-in for randomBytes(n).toString("hex"). */
export function randomHex(length: number): string {
  return bytesToHex(randomBytesWeb(length));
}

/** Sync base64url randomness — drop-in for randomBytes(n).toString("base64url"). */
export function randomBase64url(length: number): string {
  return bytesToBase64url(randomBytesWeb(length));
}

/** Async sha256 hex — crypto.subtle is async in every runtime: the call
 *  sites ripple-await honestly, never fake sync. */
export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(digest));
}

export async function sha256Base64url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return bytesToBase64url(new Uint8Array(digest));
}

/** base64url of an arbitrary string — drop-in for Buffer.from(s).toString("base64url"). */
export function stringToBase64url(input: string): string {
  return bytesToBase64url(new TextEncoder().encode(input));
}

/** base64url decode to utf8 string — drop-in for Buffer.from(s,"base64url").toString("utf8"). */
export function base64urlToString(input: string): string {
  const b64 = input.replaceAll("-", "+").replaceAll("_", "/");
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
