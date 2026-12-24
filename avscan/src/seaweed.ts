/**
 * seaweed — minimal SigV4-signed S3 GET client, ported from
 * primebrick-us-v3/storage/src/services/seaweed-client.ts (read path only).
 * The scanner reads object bytes straight from the object store: it IS the
 * scan authority, so the serving gate cannot apply to it (pending bytes
 * are exactly what it must read).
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

function signRequest(cfg: S3ClientConfig, method: string, canonicalUri: string): { authorization: string; amzDate: string; payloadHash: string } {
  const payloadHash = sha256Hex("");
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
  return {
    authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    amzDate,
    payloadHash,
  };
}

/** GET object bytes — null when the object is absent, throws on other failures. */
export async function s3GetObject(cfg: S3ClientConfig, bucket: string, key: string): Promise<Buffer | null> {
  const uri = `/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const { authorization, amzDate, payloadHash } = signRequest(cfg, "GET", uri);
  const res = await fetch(`${cfg.endpoint}${uri}`, {
    method: "GET",
    headers: { "x-amz-date": amzDate, "x-amz-content-sha256": payloadHash, authorization },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`s3 GET ${bucket}/${key} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return Buffer.from(await res.arrayBuffer());
}
