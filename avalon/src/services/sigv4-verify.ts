/**
 * SigV4 verification — the security boundary of the S3 surface. Inverse of
 * the AWS Signature Version 4 signing process: reconstruct the canonical
 * request from the received material, recompute the signature under the
 * credential's plaintext secret (transparent FLE read at the caller), and
 * compare constant-time.
 *
 * Design invariants (verified against real AWS SDK output in the workspace
 * spec scripts/object-storage-sigv4-verifier.test.mjs):
 * - the canonical URI is the RAW received path — the SDK signs exactly the
 *   encoded path it transmits; re-encoding diverges by construction;
 * - the payload hash line is the x-amz-content-sha256 header VALUE as-is
 *   (S3 signs the header value — UNSIGNED-PAYLOAD included), never a
 *   recomputation of the body;
 * - region/service/amz-date come from the credential scope and headers of
 *   the request itself — self-consistent inverse verification, never config.
 */
import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { logger } from "@primebrick/sdk";

export interface SigV4VerifyInput {
  method: string;
  /** Raw request path exactly as received (already URI-encoded by the client). */
  rawPath: string;
  /** Raw query string without the leading '?'. */
  rawQuery: string;
  /** Received headers — lookup is case-insensitive (node lowercases anyway). */
  headers: Record<string, string | string[] | undefined>;
  /** The credential plaintext secret (FLE-opened server-side by the caller). */
  secretKey: string;
}

export interface SigV4VerifyResult {
  ok: boolean;
  accessKeyId?: string;
  error?: string;
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const v = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(v)) return v.join(",");
  return v;
}

/** Canonicalize one header value per SigV4: trim and collapse sequential
 *  inner whitespace to single spaces. */
function canonValue(value: string): string {
  return value.trim().replace(/ +/g, " ");
}

/** Canonical query: pairs sorted byte-wise by encoded name, then value.
 *  Received pairs are already encoded — decode/re-encode would diverge. */
function canonicalQuery(rawQuery: string): string {
  if (rawQuery.length === 0) return "";
  const pairs = rawQuery.split("&").filter((p) => p.length > 0);
  const keyed = pairs.map((p) => {
    const eq = p.indexOf("=");
    return eq === -1 ? { name: p, value: "", pair: `${p}=` } : { name: p.slice(0, eq), value: p.slice(eq + 1), pair: p };
  });
  keyed.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  return keyed.map((k) => k.pair).join("&");
}

export function verifySigV4(input: SigV4VerifyInput): SigV4VerifyResult {
  const authorization = headerValue(input.headers, "authorization");
  if (!authorization || !authorization.startsWith("AWS4-HMAC-SHA256 ")) {
    return { ok: false, error: "missing or non-SigV4 authorization" };
  }
  const attrs: Record<string, string> = {};
  for (const part of authorization.slice("AWS4-HMAC-SHA256 ".length).split(/,\s*/)) {
    const eq = part.indexOf("=");
    if (eq > 0) attrs[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  const credential = attrs["Credential"];
  const signedHeaders = attrs["SignedHeaders"];
  const providedSignature = attrs["Signature"];
  if (!credential || !signedHeaders || !providedSignature) {
    return { ok: false, error: "malformed SigV4 authorization attributes" };
  }
  const credParts = credential.split("/");
  if (credParts.length !== 5 || credParts[4] !== "aws4_request") {
    return { ok: false, error: "malformed credential scope" };
  }
  const [accessKeyId, dateStamp, region, service] = credParts;

  const amzDate = headerValue(input.headers, "x-amz-date");
  const payloadHash = headerValue(input.headers, "x-amz-content-sha256");
  if (!amzDate || !payloadHash) {
    return { ok: false, error: "missing x-amz-date or x-amz-content-sha256" };
  }

  // Canonical headers — exactly the signed set, in the signed order (the
  // SDK emits them sorted; the signedHeaders list order is canonical).
  const signedList = signedHeaders.split(";").filter((h) => h.length > 0);
  const canonicalHeadersLines: string[] = [];
  for (const name of signedList) {
    let value = headerValue(input.headers, name);
    // Proxy-aware inverse reconstruction: `host` is a Fetch-spec forbidden
    // header — undici drops it on the BE outbound hop by construction, so the
    // verbatim client-signed host can never arrive AS `host`. The BE
    // transports it in `x-forwarded-host` (port included). Soundness: this is
    // transport, not trust — verification stays self-consistent because the
    // signature must match the reconstruction either way; a client spoofing
    // x-forwarded-host only changes what they must have signed to pass.
    if (name === "host") {
      const forwarded = headerValue(input.headers, "x-forwarded-host");
      if (forwarded !== undefined) value = forwarded;
    }
    if (value === undefined) {
      return { ok: false, error: `signed header '${name}' absent from the request` };
    }
    canonicalHeadersLines.push(`${name}:${canonValue(value)}\n`);
  }

  const canonicalRequest = [
    input.method.toUpperCase(),
    input.rawPath.length > 0 ? input.rawPath : "/",
    canonicalQuery(input.rawQuery),
    canonicalHeadersLines.join("") ,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    `${dateStamp}/${region}/${service}/aws4_request`,
    createHash("sha256").update(canonicalRequest, "utf8").digest("hex"),
  ].join("\n");

  const kDate = hmac(`AWS4${input.secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, "aws4_request");
  const computed = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  const a = Buffer.from(computed, "utf8");
  const b = Buffer.from(providedSignature, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    // Security-boundary observability (permanent): mismatch diagnostics carry
    // the reconstruction inputs — NEVER the secret, never the signing key.
    logger.warn("[sigv4] signature mismatch diagnostics", {
      keyShape: input.secretKey.startsWith("enc:v1:") ? "SEALED-CIPHERTEXT-USED-AS-KEY" : `plaintext len ${input.secretKey.length}`,
      canonicalRequest,
      stringToSign,
      computedPrefix: computed.slice(0, 12),
      providedPrefix: providedSignature.slice(0, 12),
    });
    return { ok: false, error: "signature mismatch" };
  }
  return { ok: true, accessKeyId };
}
