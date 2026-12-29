/**
 * export-renderer — the Blaise half of the entity-export document channel
 * (P8, architettura ratificata utente 2026-12-27).
 *
 * The flow inside this module is the choreography half of the architecture:
 * Blaise pulls the rows DIRECTLY from the owning brick over signed
 * machine-to-machine HTTP — never through NATS, never through the owner's
 * database. The requester's serialized user context rides the internal
 * headers (the same transport truth as gateway-proxied user traffic), so
 * the owner evaluates the stream AS that user: RBAC and the FLE column
 * filter are enforced at the owner's edge, identical to the interactive
 * list. Blaise never re-derives columns, never queries the owner's
 * dictionaries — the pull meta frame carries everything the renderer needs.
 *
 * Memory posture: rows are never materialized on either side. The pull
 * stream decodes lazily into the export engine's async-iterable `data`
 * contract; the ARTIFACT is buffered because delivery (avalon uploadBytes)
 * is a contiguous-bytes contract — the unbounded part of the channel is
 * the row set, never the file.
 *
 * Template materialization: the export engine consumes the template as a
 * FILE (ExcelJS/Handlebars readFile contract). Blaise custodies template
 * BYTES in avalon — they are materialized into an in-container temp file
 * for the render duration and deleted in `finally` (dottrina temp-in-docker
 * honored by construction: Blaise only ever runs inside a container).
 */
import { Writable } from "node:stream";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { internalFetch, consumeEntityPull, exportDataWithTemplateToStream, logger, extJsonStringify } from "@primebrick/sdk";
import type { ExportFileType } from "@primebrick/sdk";

export interface EntityExportDescriptor {
  kind: "entity_export";
  /** Owner service code as registered in the mesh census (e.g. `crm`). */
  service: string;
  entity: string;
  file_type: ExportFileType;
  /** The list-contract filter state the user had applied — same query shape
   *  as `service.stream()` consumes. */
  filters?: Record<string, unknown>;
  locale?: string;
  timezone?: string;
  /** The requester's serialized AuthUser headers (x-user-*) — captured by the
   *  owner at click time and transported inside the generation request so the
   *  pull is evaluated AS that user. Point-in-time by design: the document is
   *  the answer to the request AS MADE, which is the audit-honest semantics. */
  user_headers: Record<string, string>;
}

export interface ExportRenderResult {
  bytes: Buffer;
  mime: string;
  extension: string;
  rows: number | null;
}

const MIME: Record<ExportFileType, string> = {
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  html: "text/html",
};

class BufferSink extends Writable {
  readonly chunks: Buffer[] = [];
  _write(chunk: Buffer | string, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    callback();
  }
  buffer(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

/** Render one entity export: pull the rows from the owner, stream them into
 *  the template engine, return the finished artifact bytes. Throws loudly on
 *  any contract violation — the worker's retry/attempts machinery owns the
 *  failure semantics. */
export async function renderEntityExport(
  descriptor: EntityExportDescriptor,
  ownerBaseUrl: string,
  templateBytes: Buffer,
): Promise<ExportRenderResult> {
  const fileType = descriptor.file_type;
  // The template file extension follows the ENGINE contract, not the output
  // format: csv and xlsx both derive from the xlsx layout template; html
  // consumes a Handlebars html template.
  const templateExtension = fileType === "html" ? "html" : "xlsx";
  const tempDir = await mkdtemp(join(tmpdir(), "blaise-export-"));
  const templatePath = join(tempDir, `template-${randomUUID()}.${templateExtension}`);
  try {
    // P8 template truth: the layout template is OWNER-owned — pulled over the
    // same signed machine-to-machine channel as the rows, never transported
    // in the generation payload (metadata-only contract), never detoured
    // through avalon. Owner edits go live at the next render. The worker-passed
    // bytes are the blaise envelope's and are never consumed for exports.
    void templateBytes;
    const tplResponse = await internalFetch(`${ownerBaseUrl}/api/v1/entities/${encodeURIComponent(descriptor.entity)}/internal/export-template`, {
      method: "POST",
      headers: {
        ...descriptor.user_headers,
        "content-type": "application/json",
      },
      body: extJsonStringify({ file_type: fileType }),
    });
    if (!tplResponse.ok) {
      const text = await tplResponse.text().catch(() => "");
      throw new Error(
        `template door answered ${tplResponse.status} — the owner carries no usable export layout for '${descriptor.entity}': ${text.slice(0, 300)}`,
      );
    }
    const ownerTemplateBytes = Buffer.from(await tplResponse.arrayBuffer());
    await writeFile(templatePath, ownerTemplateBytes);

    const url = `${ownerBaseUrl}/api/v1/entities/${encodeURIComponent(descriptor.entity)}/internal/stream`;
    const body = {
      ...(descriptor.filters ?? {}),
      file_type: fileType,
      ...(descriptor.locale ? { locale: descriptor.locale } : {}),
      ...(descriptor.timezone ? { timezone: descriptor.timezone } : {}),
    };
    const response = await internalFetch(url, {
      method: "POST",
      headers: {
        ...descriptor.user_headers,
        "content-type": "application/json",
      },
      body: extJsonStringify(body),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(
        `pull door ${url} answered ${response.status} — the owner refused the export stream: ${text.slice(0, 300)}`,
      );
    }
    if (!response.body) throw new Error("pull door answered without a body — no stream to consume");

    const consumed = await consumeEntityPull(response.body as ReadableStream<Uint8Array>);
    const config = consumed.toConfig(descriptor.timezone ?? "Europe/Rome");

    const sink = new BufferSink();
    await exportDataWithTemplateToStream(templatePath, sink, fileType, config);
    await new Promise<void>((resolvePromise, rejectPromise) => {
      sink.end(() => resolvePromise());
      sink.on("error", rejectPromise);
    });

    logger.info(
      `entity export rendered: ${descriptor.service}/${descriptor.entity} ${fileType} — ${consumed.rows ?? "?"} rows, ${sink.buffer().length} bytes`,
      { tags: ["export-renderer"] },
    );
    return {
      bytes: sink.buffer(),
      mime: MIME[fileType],
      extension: fileType,
      rows: consumed.rows,
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Type guard — the worker dispatches on the payload discriminator. The
 *  shape check is deliberately minimal here: the door validates the query
 *  contract, and a malformed descriptor fails the generation loudly with
 *  the truth in the error. */
export function isEntityExportPayload(payload: Record<string, unknown> | null | undefined): payload is Record<string, unknown> & EntityExportDescriptor {
  return (
    !!payload &&
    payload.kind === "entity_export" &&
    typeof payload.service === "string" &&
    typeof payload.entity === "string" &&
    (payload.file_type === "csv" || payload.file_type === "xlsx" || payload.file_type === "html") &&
    typeof payload.user_headers === "object" &&
    payload.user_headers !== null
  );
}
