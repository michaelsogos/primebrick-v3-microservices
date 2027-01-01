/**
 * FormatValidation — the L2 format layer (feature-drive-file-explorer TIC
 * 2027-01-01, ratifiche utente D1/D2/D3). Pure functions: bytes + claim in,
 * verdict out — zero database, zero storage, zero configuration. The SAME
 * validator serves the ingest conviction (born-invalid files) and the
 * user-driven rescan: one source of truth, never two divergent judges.
 *
 * Doctrine (verbatim user order 2027-01-01): "non possiamo fare upload e poi
 * non è pdf — se è così deve finire in quarantena come errore di MIME TYPE o
 * FORMATO NON VALIDO tra L1 e L3". The validation sits exactly there: after
 * the L1/L2 danger gates, before the L3 antivirus truth.
 *
 * The claim model: the pretense being validated is what the user SEES — the
 * filename extension first; absent an extension the declared mime is the
 * only remaining pretense. Validation is STRUCTURAL, never magic-byte
 * gullibility: a pdf must end with %%EOF, a zip must parse its central
 * directory, an image must carry its terminating structure. Truncated or
 * corrupt files fail even when their head lies correctly.
 *
 * Verdict vocabulary:
 *  - pass: the bytes ARE what is claimed (or a compatible truth — the zip
 *    claim accepts every zip-family container because the container IS the
 *    truth of the archive). refinedMime carries the deepest detected truth
 *    (a docx is never recorded as bare application/zip again).
 *  - convicted mime_mismatch: the bytes are a valid DIFFERENT format — the
 *    file is something real, just not what it claims (D1 verbatim).
 *  - convicted invalid_format: the bytes are no valid format at all —
 *    garbage, truncation, corruption.
 *  - no_claim: nothing is claimed (extensionless/octet-stream honesty) —
 *    unknown binary is legitimate, there is no lie to punish.
 *
 * v1 coverage boundary (ledgered): the probe table covers the office/image/
 * archive/text families the platform previews. Extensions with no probe
 * (.dwg, .psd, …) carry no claim the validator can test — they pass as
 * honest unknowns. Probe depth per format is documented on each probe;
 * evolution of the table is exactly what the rescan-acquittal path serves.
 */
import { inflateRawSync } from "node:zlib";

export type FormatFamily =
  | "pdf" | "png" | "jpeg" | "gif" | "webp"
  | "zip" | "ooxml-word" | "ooxml-sheet" | "ooxml-pres"
  | "odf-text" | "odf-sheet" | "odf-pres"
  | "7z" | "mp4" | "text";

export const FAMILY_MIME: Record<FormatFamily, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  zip: "application/zip",
  "ooxml-word": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "ooxml-sheet": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "ooxml-pres": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "odf-text": "application/vnd.oasis.opendocument.text",
  "odf-sheet": "application/vnd.oasis.opendocument.spreadsheet",
  "odf-pres": "application/vnd.oasis.opendocument.presentation",
  "7z": "application/x-7z-compressed",
  mp4: "video/mp4",
  text: "text/plain",
};

export type FormatVerdict =
  | { outcome: "pass"; refinedMime: string; claimedFormat: FormatFamily }
  | { outcome: "convicted"; invalidClass: "mime_mismatch" | "invalid_format"; claimedFormat: FormatFamily; detectedFormat: FormatFamily | null; detectedMime: string | null; reason: string }
  | { outcome: "no_claim" };

// ─── claim derivation ─────────────────────────────────────────────────────

const EXTENSION_FAMILY: Record<string, FormatFamily> = {
  pdf: "pdf",
  png: "png",
  jpg: "jpeg",
  jpeg: "jpeg",
  gif: "gif",
  webp: "webp",
  docx: "ooxml-word",
  xlsx: "ooxml-sheet",
  pptx: "ooxml-pres",
  odt: "odf-text",
  ods: "odf-sheet",
  odp: "odf-pres",
  zip: "zip",
  "7z": "7z",
  mp4: "mp4",
  mov: "mp4",
  txt: "text",
  md: "text",
  csv: "text",
  log: "text",
  json: "text",
  xml: "text",
  svg: "text",
};

const MIME_FAMILY: Record<string, FormatFamily> = {};
for (const [family, mime] of Object.entries(FAMILY_MIME)) {
  MIME_FAMILY[mime] = family as FormatFamily;
}
// csv/txt share the text family — the mime table the family-mime inversion loses.
MIME_FAMILY["text/csv"] = "text";
MIME_FAMILY["text/markdown"] = "text";

/** The claim the user makes — the filename extension is the user-visible
 *  truth and wins; absent a mapped extension, the declared mime is the only
 *  remaining pretense. octet-stream declares nothing. */
export function claimOf(uploadKey: string, declaredMime: string | null): FormatFamily | null {
  const base = uploadKey.slice(uploadKey.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  if (dot > 0 && dot < base.length - 1) {
    const ext = base.slice(dot + 1).toLowerCase();
    const fam = EXTENSION_FAMILY[ext];
    if (fam) return fam;
  }
  if (declaredMime && declaredMime !== "application/octet-stream") {
    const fam = MIME_FAMILY[declaredMime.toLowerCase().split(";")[0].trim()];
    if (fam) return fam;
  }
  return null;
}

// ─── structural probes ────────────────────────────────────────────────────

function probePdf(bytes: Buffer): boolean {
  if (bytes.length < 16) return false;
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") return false;
  // the EOF marker closes the document — a truncated pdf is not a pdf,
  // whatever its head claims. Tail scan absorbs trailing whitespace padding.
  const tail = bytes.subarray(Math.max(0, bytes.length - 1024)).toString("latin1");
  return tail.includes("%%EOF");
}

function probePng(bytes: Buffer): boolean {
  if (bytes.length < 40) return false;
  const magic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) if (bytes[i] !== magic[i]) return false;
  // first chunk must be IHDR with length 13 — the image header opens the file.
  if (bytes.readUInt32BE(8) !== 13) return false;
  if (bytes.subarray(12, 16).toString("ascii") !== "IHDR") return false;
  // IEND terminates the stream — its type code lives in the tail.
  const tail = bytes.subarray(Math.max(0, bytes.length - 32)).toString("ascii");
  return tail.includes("IEND");
}

function probeJpeg(bytes: Buffer): boolean {
  if (bytes.length < 16) return false;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return false;
  const tail = bytes.subarray(Math.max(0, bytes.length - 16));
  for (let i = tail.length - 2; i >= 0; i--) {
    if (tail[i] === 0xff && tail[i + 1] === 0xd9) return true;
  }
  return false;
}

function probeGif(bytes: Buffer): boolean {
  if (bytes.length < 16) return false;
  const head = bytes.subarray(0, 6).toString("ascii");
  if (head !== "GIF87a" && head !== "GIF89a") return false;
  return bytes[bytes.length - 1] === 0x3b;
}

function probeWebp(bytes: Buffer): boolean {
  if (bytes.length < 16) return false;
  if (bytes.subarray(0, 4).toString("ascii") !== "RIFF") return false;
  if (bytes.subarray(8, 12).toString("ascii") !== "WEBP") return false;
  // RIFF size consistency — the declared payload size must agree with the
  // physical length within the one-byte evenness padding the format allows.
  const declared = bytes.readUInt32LE(4);
  return declared + 8 === bytes.length || declared + 8 === bytes.length - 1;
}

function probeMp4(bytes: Buffer): boolean {
  if (bytes.length < 16) return false;
  if (bytes.subarray(4, 8).toString("ascii") !== "ftyp") return false;
  const boxSize = bytes.readUInt32BE(0);
  if (boxSize < 8 || boxSize > bytes.length) return false;
  // major brand — printable ascii in practice for every in-the-wild brand.
  const brand = bytes.subarray(8, 12).toString("ascii");
  return /^[a-z0-9 ]{4}$/i.test(brand);
}

function probe7z(bytes: Buffer): boolean {
  if (bytes.length < 32) return false;
  const magic = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c];
  for (let i = 0; i < 6; i++) if (bytes[i] !== magic[i]) return false;
  // v1 depth ledgered: magic + minimum header presence. The full 7z header
  // chain parse arrives with probe evolution — the format is rare enough in
  // the drive corpus that the shallow probe is the honest tradeoff.
  return true;
}

function probeText(bytes: Buffer): boolean {
  if (bytes.length === 0) return true;
  const sample = bytes.subarray(0, Math.min(bytes.length, 65536));
  for (const b of sample) {
    if (b === 0x00) return false;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(sample);
    return true;
  } catch {
    return false;
  }
}

// ─── zip family — the container parse everything office rides on ──────────

type ZipEntry = { name: string; method: number; compressedSize: number; uncompressedSize: number; localOffset: number };

/** Central directory parse — returns null when the structure does not hold
 *  together. Validity here IS the zip probe: the end record exists, the
 *  directory fits inside the bytes, every entry header parses. */
function parseZipCentralDirectory(bytes: Buffer): ZipEntry[] | null {
  if (bytes.length < 22) return null;
  // EOCD scan — the record can sit anywhere in the last 64k+22 by spec; the
  // v1 window of 4k covers every non-archival-comment file in practice.
  const windowStart = Math.max(0, bytes.length - (4096 + 22));
  let eocdAt = -1;
  for (let i = bytes.length - 22; i >= windowStart; i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      eocdAt = i;
      break;
    }
  }
  if (eocdAt < 0) return null;
  const entryCount = bytes.readUInt16LE(eocdAt + 10);
  const cdSize = bytes.readUInt32LE(eocdAt + 12);
  const cdOffset = bytes.readUInt32LE(eocdAt + 16);
  if (cdOffset + cdSize > bytes.length) return null;
  const entries: ZipEntry[] = [];
  let pos = cdOffset;
  for (let n = 0; n < entryCount; n++) {
    if (pos + 46 > bytes.length) return null;
    if (bytes.readUInt32LE(pos) !== 0x02014b50) return null;
    const method = bytes.readUInt16LE(pos + 10);
    const compressedSize = bytes.readUInt32LE(pos + 20);
    const uncompressedSize = bytes.readUInt32LE(pos + 24);
    const nameLen = bytes.readUInt16LE(pos + 28);
    const extraLen = bytes.readUInt16LE(pos + 30);
    const commentLen = bytes.readUInt16LE(pos + 32);
    const localOffset = bytes.readUInt32LE(pos + 42);
    if (pos + 46 + nameLen > bytes.length) return null;
    const name = bytes.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    entries.push({ name, method, compressedSize, uncompressedSize, localOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Extract one entry's bytes — store and deflate, the two methods the
 *  office formats ever use. Null when the local structure disagrees. */
function extractZipEntry(bytes: Buffer, entry: ZipEntry): Buffer | null {
  const off = entry.localOffset;
  if (off + 30 > bytes.length) return null;
  if (bytes.readUInt32LE(off) !== 0x04034b50) return null;
  const nameLen = bytes.readUInt16LE(off + 26);
  const extraLen = bytes.readUInt16LE(off + 28);
  const dataAt = off + 30 + nameLen + extraLen;
  if (dataAt + entry.compressedSize > bytes.length) return null;
  const raw = bytes.subarray(dataAt, dataAt + entry.compressedSize);
  try {
    if (entry.method === 0) return Buffer.from(raw);
    if (entry.method === 8) return inflateRawSync(raw);
    return null;
  } catch {
    return null;
  }
}

type ZipProbeResult = { valid: boolean; refined: FormatFamily | null };

/** The zip-family structural truth in one pass: container validity first,
 *  then the inner refinement — [Content_Types].xml marks OOXML, the stored
 *  first-entry mimetype marks ODF. The refinement is what lets the platform
 *  record the honest document mime instead of the bare container lie. */
function probeZipFamily(bytes: Buffer): ZipProbeResult {
  const entries = parseZipCentralDirectory(bytes);
  if (!entries || entries.length === 0) return { valid: false, refined: null };
  // ODF — the mimetype entry is first and stored uncompressed by spec.
  if (entries[0].name === "mimetype" && entries[0].method === 0) {
    const content = extractZipEntry(bytes, entries[0]);
    if (content) {
      const mime = content.toString("utf8").trim();
      if (mime === FAMILY_MIME["odf-text"]) return { valid: true, refined: "odf-text" };
      if (mime === FAMILY_MIME["odf-sheet"]) return { valid: true, refined: "odf-sheet" };
      if (mime === FAMILY_MIME["odf-pres"]) return { valid: true, refined: "odf-pres" };
    }
  }
  // OOXML — the content-types part is mandatory by spec.
  const ct = entries.find((e) => e.name === "[Content_Types].xml");
  if (ct) {
    const content = extractZipEntry(bytes, ct);
    if (content) {
      const xml = content.toString("utf8");
      if (xml.includes("wordprocessingml.document.main+xml")) return { valid: true, refined: "ooxml-word" };
      if (xml.includes("spreadsheetml.sheet.main+xml")) return { valid: true, refined: "ooxml-sheet" };
      if (xml.includes("presentationml.presentation.main+xml")) return { valid: true, refined: "ooxml-pres" };
      // content-types exists but names no office document — a zip carrying
      // xml structure, still a valid zip container.
    }
  }
  return { valid: true, refined: "zip" };
}

function probeZip(bytes: Buffer): boolean {
  return probeZipFamily(bytes).valid;
}

function probeOoxml(bytes: Buffer, wanted: FormatFamily): boolean {
  const r = probeZipFamily(bytes);
  return r.valid && r.refined === wanted;
}

function probeOdf(bytes: Buffer, wanted: FormatFamily): boolean {
  const r = probeZipFamily(bytes);
  return r.valid && r.refined === wanted;
}

// ─── the verdict machine ──────────────────────────────────────────────────

function probeFamily(family: FormatFamily, bytes: Buffer): boolean {
  switch (family) {
    case "pdf": return probePdf(bytes);
    case "png": return probePng(bytes);
    case "jpeg": return probeJpeg(bytes);
    case "gif": return probeGif(bytes);
    case "webp": return probeWebp(bytes);
    case "zip": return probeZip(bytes);
    case "ooxml-word": return probeOoxml(bytes, "ooxml-word");
    case "ooxml-sheet": return probeOoxml(bytes, "ooxml-sheet");
    case "ooxml-pres": return probeOoxml(bytes, "ooxml-pres");
    case "odf-text": return probeOdf(bytes, "odf-text");
    case "odf-sheet": return probeOdf(bytes, "odf-sheet");
    case "odf-pres": return probeOdf(bytes, "odf-pres");
    case "7z": return probe7z(bytes);
    case "mp4": return probeMp4(bytes);
    case "text": return probeText(bytes);
  }
}

/** Magic-level presence — the head signature alone, no structure. Used ONLY
 *  as detection evidence: bytes carrying a binary format magic are never
 *  "plain text", whatever their decodability — the canonical truncation
 *  shape is a head that lies followed by structure that never arrives
 *  (forensic convention, file(1) behaves the same; the accepted false
 *  positive is a text file whose first bytes spell a format magic). */
function magicFormatPresent(bytes: Buffer): boolean {
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString("latin1") === "%PDF-") return true;
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true;
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString("ascii") === "GIF8") return true;
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString("ascii") === "RIFF") return true;
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) return true;
  if (bytes.length >= 6 && bytes[0] === 0x37 && bytes[1] === 0x7a && bytes[2] === 0xbc && bytes[3] === 0xaf) return true;
  if (bytes.length >= 8 && bytes.subarray(4, 8).toString("ascii") === "ftyp") return true;
  return false;
}

/** What ARE these bytes — every probe tried, the deepest truth first
 *  (zip-family refinement before bare container). Null when nothing valid
 *  recognizes them: the honest "these bytes are nothing we know". */
function detectAnyFormat(bytes: Buffer): { family: FormatFamily; refinedMime: string } | null {
  // zip-family first — its parse subsumes office formats; then the
  // self-describing binaries; text last because utf8-decodability is the
  // weakest signature of all, and it never applies to bytes that carry a
  // binary format magic (truncation evidence, never text).
  const zip = probeZipFamily(bytes);
  if (zip.valid && zip.refined && zip.refined !== "zip") return { family: zip.refined, refinedMime: FAMILY_MIME[zip.refined] };
  if (probePdf(bytes)) return { family: "pdf", refinedMime: FAMILY_MIME.pdf };
  if (probePng(bytes)) return { family: "png", refinedMime: FAMILY_MIME.png };
  if (probeJpeg(bytes)) return { family: "jpeg", refinedMime: FAMILY_MIME.jpeg };
  if (probeGif(bytes)) return { family: "gif", refinedMime: FAMILY_MIME.gif };
  if (probeWebp(bytes)) return { family: "webp", refinedMime: FAMILY_MIME.webp };
  if (probeMp4(bytes)) return { family: "mp4", refinedMime: FAMILY_MIME.mp4 };
  if (probe7z(bytes)) return { family: "7z", refinedMime: FAMILY_MIME["7z"] };
  if (zip.valid) return { family: "zip", refinedMime: FAMILY_MIME.zip };
  if (!magicFormatPresent(bytes) && probeText(bytes)) return { family: "text", refinedMime: FAMILY_MIME.text };
  return null;
}

const FORMAT_HUMAN: Record<FormatFamily, string> = {
  pdf: "PDF",
  png: "PNG image",
  jpeg: "JPEG image",
  gif: "GIF image",
  webp: "WebP image",
  zip: "ZIP archive",
  "ooxml-word": "Word document (docx)",
  "ooxml-sheet": "Excel spreadsheet (xlsx)",
  "ooxml-pres": "PowerPoint presentation (pptx)",
  "odf-text": "OpenDocument text (odt)",
  "odf-sheet": "OpenDocument spreadsheet (ods)",
  "odf-pres": "OpenDocument presentation (odp)",
  "7z": "7z archive",
  mp4: "MP4 video",
  text: "plain text",
};

/** THE validator — claim-driven structural validation. Same bytes + same
 *  claim = same verdict, forever: determinism is what makes both the ingest
 *  conviction and the rescan re-examination meaningful. */
export function validateFormat(bytes: Buffer, uploadKey: string, declaredMime: string | null): FormatVerdict {
  const claim = claimOf(uploadKey, declaredMime);
  if (!claim) return { outcome: "no_claim" };
  if (probeFamily(claim, bytes)) {
    // the claim holds — the refined mime is the deepest detected truth:
    // a zip-family claim refinement surfaces the real document type; for
    // self-describing formats the family mime IS the truth.
    let refinedMime = FAMILY_MIME[claim];
    if (claim === "zip" || claim.startsWith("ooxml-") || claim.startsWith("odf-")) {
      const zipResult = probeZipFamily(bytes);
      if (zipResult.valid && zipResult.refined) refinedMime = FAMILY_MIME[zipResult.refined];
    }
    return { outcome: "pass", refinedMime, claimedFormat: claim };
  }
  const detected = detectAnyFormat(bytes);
  if (detected) {
    return {
      outcome: "convicted",
      invalidClass: "mime_mismatch",
      claimedFormat: claim,
      detectedFormat: detected.family,
      detectedMime: detected.refinedMime,
      reason: `the file claims to be ${FORMAT_HUMAN[claim]} but the bytes are a valid ${FORMAT_HUMAN[detected.family]} — mime type mismatch`,
    };
  }
  return {
    outcome: "convicted",
    invalidClass: "invalid_format",
    claimedFormat: claim,
    detectedFormat: null,
    detectedMime: null,
    reason: `the file claims to be ${FORMAT_HUMAN[claim]} but the bytes are not a valid ${FORMAT_HUMAN[claim]} nor any other readable format — corrupted, truncated or meaningless content`,
  };
}
