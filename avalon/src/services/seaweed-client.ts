/**
 * seaweed-client — internal S3 object operations for the byte path.
 * The service is the ONLY SeaweedFS client in the platform (contract:
 * bytes never flow direct to the object store). SigV4 signing is minimal
 * and internal, extended from the bucket-provisioning precedent.
 */
import { createHmac, createHash } from "node:crypto";

function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}
function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

export interface S3ClientConfig {
  endpoint: string;
  accessKey: string;
  secretKey: string;
}

function signRequest(
  cfg: S3ClientConfig,
  method: string,
  canonicalUri: string,
  payloadHash: string,
): { authorization: string; amzDate: string } {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const dateStamp = amzDate.slice(0, 8);
  const region = "us-east-1";
  const host = new URL(cfg.endpoint).host;
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [method, canonicalUri, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const kDate = hmac(`AWS4${cfg.secretKey}`, dateStamp);
  const kSigning = hmac(hmac(hmac(kDate, region), "s3"), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");
  return { authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`, amzDate };
}

/** PUT an object — byte-exact, content-addressed key. Throws on non-2xx. */
export async function s3PutObject(cfg: S3ClientConfig, bucket: string, key: string, bytes: Buffer, mime: string): Promise<void> {
  const uri = `/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const payloadHash = sha256Hex(bytes);
  const { authorization, amzDate } = signRequest(cfg, "PUT", uri, payloadHash);
  const res = await fetch(`${cfg.endpoint}${uri}`, {
    method: "PUT",
    headers: {
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payloadHash,
      authorization,
      "content-type": mime,
      "content-length": String(bytes.length),
    },
    body: new Uint8Array(bytes),
  });
  if (!res.ok) throw new Error(`s3 PUT ${bucket}/${key} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
}

/** GET an object — returns byte-exact Buffer or null on 404. */
export async function s3GetObject(cfg: S3ClientConfig, bucket: string, key: string): Promise<Buffer | null> {
  const uri = `/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const payloadHash = sha256Hex("");
  const { authorization, amzDate } = signRequest(cfg, "GET", uri, payloadHash);
  const res = await fetch(`${cfg.endpoint}${uri}`, {
    method: "GET",
    headers: { "x-amz-date": amzDate, "x-amz-content-sha256": payloadHash, authorization },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`s3 GET ${bucket}/${key} failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** DELETE an object — idempotent-ish, throws on hard failure. */
export async function s3DeleteObject(cfg: S3ClientConfig, bucket: string, key: string): Promise<void> {
  const uri = `/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const payloadHash = sha256Hex("");
  const { authorization, amzDate } = signRequest(cfg, "DELETE", uri, payloadHash);
  const res = await fetch(`${cfg.endpoint}${uri}`, {
    method: "DELETE",
    headers: { "x-amz-date": amzDate, "x-amz-content-sha256": payloadHash, authorization },
  });
  if (!res.ok && res.status !== 404 && res.status !== 204) {
    throw new Error(`s3 DELETE ${bucket}/${key} failed: ${res.status}`);
  }
}
