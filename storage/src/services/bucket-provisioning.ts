/**
 * Boot-time physical bucket provisioning (shape A fixed buckets — T3 contract:
 * primebrick-ingest/private/quarantine/assets). Idempotent: CreateBucket 409
 * BucketAlreadyOwnedByYou is success. SigV4 client signing is minimal and
 * INTERNAL — the service is the only SeaweedFS client in the platform.
 */
import { createHmac, createHash } from "node:crypto";
import { logger } from "@primebrick/sdk";

function sha256Hex(data: string): string {
  return createHash("sha256").update(data, "utf8").digest("hex");
}
function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

export async function provisionPhysicalBuckets(opts: {
  endpoint: string;
  accessKey: string;
  secretKey: string;
  buckets: string[];
}): Promise<void> {
  const { endpoint, accessKey, secretKey, buckets } = opts;
  for (const bucket of buckets) {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const dateStamp = amzDate.slice(0, 8);
    const region = "us-east-1";
    const service = "s3";
    const host = new URL(endpoint).host;
    const canonicalUri = `/${bucket}/`;
    const payloadHash = sha256Hex("");
    const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
    const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
    const canonicalRequest = ["PUT", canonicalUri, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
    const scope = `${dateStamp}/${region}/${service}/aws4_request`;
    const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
    const kDate = hmac(`AWS4${secretKey}`, dateStamp);
    const kRegion = hmac(kDate, region);
    const kService = hmac(kRegion, service);
    const kSigning = hmac(kService, "aws4_request");
    const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");
    const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const res = await fetch(`${endpoint}${canonicalUri}`, {
      method: "PUT",
      headers: { host, "x-amz-date": amzDate, "x-amz-content-sha256": payloadHash, authorization },
    });
    if (res.ok || res.status === 409) {
      logger.done(`physical bucket ready: ${bucket}`, { tags: ["storage"] });
    } else {
      const body = await res.text();
      logger.error(`physical bucket provisioning failed: ${bucket} — ${res.status} ${body.slice(0, 200)}`, { tags: ["storage"] });
      throw new Error(`bucket provisioning failed for ${bucket}: ${res.status}`);
    }
  }
}
