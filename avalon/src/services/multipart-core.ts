/**
 * multipart-core — the shared multipart pure machinery consumed by BOTH
 * upload surfaces (R7.2 contract: extract/share, never copy):
 *  - the browser session path (bytepathService multipart methods — the
 *    upload_id capability model, session-auth complete/abort)
 *  - the machine S3 surface (s3surface — SigV4-authed, same entity)
 *
 * What lives here is transport-independent and I/O-free except the live-row
 * lookup: the physical-key convention, the etag computation, the
 * complete-request validation (ascending order, etag match, 5 MiB minimum
 * except the last). Staging, assembly and cleanup are bytepathService
 * methods — the service owns the physical-byte seams; this module never
 * imports it (no circularity by construction). Auth and error vocabulary
 * stay with the callers — the browser path throws BytepathError, the S3
 * surface maps onto its S3Error codes.
 */
import { createHash } from "node:crypto";
import { Filter, field } from "@primebrick/dal-pg";
import { MultipartUploadEntity } from "../domain/entities/multipart_upload_entity.js";

export const MP_MIN_PART_BYTES = 5 * 1024 * 1024;

export function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Physical staging coordinates of a part — one convention across surfaces. */
export function partPhysicalKey(uploadId: string, partNumber: number): string {
  return `mp/${uploadId}/${partNumber}`;
}

export type MultipartUploadRow = {
  uuid: string;
  version: number | bigint;
  upload_id: string;
  namespace_uuid: string;
  key: string;
  state: string;
  parts: unknown;
  expires_at: string | Date;
  declared_mime?: string | null;
};

/** A live-upload lookup violation — the callers map it onto their own error
 *  vocabulary (S3 NoSuchUpload vs bytepath 404) so the machine-facing XML
 *  surface and the browser JSON surface each keep their honest shape. */
export class NoSuchUpload extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoSuchUpload";
  }
}

/** Load the upload row enforcing the live-session gates — state initiated
 *  and unexpired. Everything else is the caller's transport vocabulary. */
export async function loadLiveMultipartUpload(svcFor: (e: never) => { find<T>(p: unknown, o: object): Promise<T | null> }, uploadId: string): Promise<MultipartUploadRow> {
  const row = await svcFor(MultipartUploadEntity as never).find<MultipartUploadRow>(null, {
    filters: [Filter.fieldValue(field(MultipartUploadEntity, "upload_id"), "=", uploadId)],
    throwIfNotFound: false,
  });
  if (!row || row.state !== "initiated") {
    throw new NoSuchUpload("the upload id does not exist or is no longer live");
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw new NoSuchUpload("the upload id is expired");
  }
  return row;
}

/** Validate a complete-request against the recorded parts — ascending order,
 *  every part present with a matching etag, the 5 MiB minimum on every part
 *  except the last. Throws with a machine-readable `mpCode` the callers map
 *  onto their own vocabulary. */
export class InvalidComplete extends Error {
  constructor(
    public mpCode: "InvalidRequest" | "InvalidPartOrder" | "InvalidPart" | "EntityTooSmall",
    message: string,
  ) {
    super(message);
    this.name = "InvalidComplete";
  }
}

export type RecordedPart = { part_number: number; etag: string; size_bytes: number; physical_key: string };

export function validateCompleteRequest(recordedRow: MultipartUploadRow, requestedParts: Array<{ part_number: number; etag: string }>): RecordedPart[] {
  if (requestedParts.length === 0) {
    throw new InvalidComplete("InvalidRequest", "the complete request must list at least one part");
  }
  const recorded = (Array.isArray(recordedRow.parts) ? recordedRow.parts : []) as RecordedPart[];
  for (let i = 0; i < requestedParts.length; i++) {
    const rp = requestedParts[i];
    if (i > 0 && rp.part_number <= requestedParts[i - 1].part_number) {
      throw new InvalidComplete("InvalidPartOrder", "parts must be listed in ascending order");
    }
    const rec = recorded.find((p) => p.part_number === rp.part_number);
    if (!rec || rec.etag !== rp.etag) {
      throw new InvalidComplete("InvalidPart", `part ${rp.part_number} is missing or its ETag does not match`);
    }
    if (i < requestedParts.length - 1 && rec.size_bytes < MP_MIN_PART_BYTES) {
      throw new InvalidComplete("EntityTooSmall", `part ${rp.part_number} is smaller than the 5 MiB minimum`);
    }
  }
  return requestedParts.map((rp) => recorded.find((p) => p.part_number === rp.part_number)!);
}
