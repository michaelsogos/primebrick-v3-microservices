/**
 * generation-worker — the persistent-queue drain that renders documents.
 *
 * Zero-instance by construction (ratifica): the work is ROWS in
 * blaise.generation_requests, never memory. The sweeper is only an
 * accelerator — correctness lives in the status machine
 * queued → taken → done | failed, with attempts-capped retries.
 *
 * Render pipeline per request:
 *   1. re-read the template SOURCE from avalon at render time (never the
 *      build artifact — an edit deposited in avalon goes live without any
 *      restart; during the post-edit scan window the serving gate defends
 *      the last clean truth and the retry absorbs the wait)
 *   2. compile with typst — payload passed as ONE JSON string in sys.inputs,
 *      the template decides what to render, never the brick
 *   3. PDF/A-2b by default (compliance conservation format; tagged PDF is
 *      the compiler's baseline accessibility, always on)
 *   4. deposit the bytes in the brick's own drive under generated/ — the
 *      staging truth; delivery into the USER's drive is the user-context
 *      write surface (T4, ledgered), never faked here
 *   5. generation_logs records the byte-truth (object identity, sha of the
 *      template rendered, duration) — the audit chain a compliance artifact
 *      must carry
 */
import { DomainService, Filter, field, Project } from "@primebrick/dal-pg";
import { internalFetch, logger, runWithSession, extJsonStringify, extJsonParse } from "@primebrick/sdk";
import { NodeCompiler, PdfStandard } from "@myriaddreamin/typst-ts-node-compiler";
import { createHash, randomUUID } from "node:crypto";
import { GenerationRequestEntity, GenerationLogEntity, DocumentTemplateEntity } from "../domain/entities/registry.js";
import { actorSession, entityActor } from "../db/entity-repo.js";
import type { AvalonFileClient } from "./avalon-file-client.js";
import type { DeliveryNotifier } from "./delivery-notifier.js";
import type { RegistryFederationAssembler } from "./registry-federation-assembler.js";
import { publishCustodyDeposit } from "./custody-publisher.js";
import { renderEntityExport, isEntityExportPayload } from "./export-renderer.js";
import { ServiceRegistryRefEntity } from "../domain/entities/service_registry_ref_entity.js";

const MACHINE_ACTOR = "system:blaise";
const MAX_ATTEMPTS = 5;
const SWEEP_BATCH = 5;

export class GenerationWorkerService extends DomainService<GenerationRequestEntity & Record<string, unknown>> {
  private readonly compiler = NodeCompiler.create();

  constructor(private readonly files: AvalonFileClient, private readonly notifier?: DeliveryNotifier, private readonly federationAssembler?: RegistryFederationAssembler) {
    super({
      entity: GenerationRequestEntity,
      actor: entityActor,
      list: { searchableKeys: [], filterableKeys: new Set() },
    });
  }

  /** Accept a generation trigger: persist the row (taken-charge semantics —
   *  the ack means durably queued, never executed) then kick the sweeper
   *  asynchronously. Returns the request uuid for correlation. */
  async accept(templateCode: string, payload: Record<string, unknown>, requesterUserUuid: string | null, actorId?: string, generationUuid?: string): Promise<string> {
    return runWithSession(actorSession(actorId ?? MACHINE_ACTOR), async () => {
      const template = await this.svcFor(DocumentTemplateEntity as never).find<{ uuid: string }>(null, {
        filters: [
          Filter.fieldValue(field(DocumentTemplateEntity, "code"), "=", templateCode),
          Filter.fieldValue(field(DocumentTemplateEntity, "enabled"), "=", true),
        ],
        throwIfNotFound: false,
      });
      if (!template) throw new Error(`unknown or disabled template: ${templateCode}`);
      const row = await this.svc.create({
        // Caller-minted identity (P8): the owner brick mints the uuid so its
        // 202 ack is truthful before the publish round-trip — idempotency key
        // by construction. Absent: the row mints its own as always.
        ...(generationUuid ? { uuid: generationUuid } : {}),
        template_uuid: template.uuid,
        requester_user_uuid: requesterUserUuid,
        payload,
        status: "queued",
        attempts: 0,
      } as never);
      const uuid = (row as { uuid: string }).uuid;
      // The user-visible log row is born WITH the request (ratifica 2026-12-24:
      // "sono lo stesso log a stati" — in-flight work is visible the moment it
      // is accepted, never a silent gap until completion). ONE row per
      // generation, updated in place through the real transitions; file_path
      // stays NULL until delivery because no file honestly exists yet.
      await this.svcFor(GenerationLogEntity as never).create({
        request_uuid: uuid,
        template_uuid: template.uuid,
        owner_user_uuid: requesterUserUuid,
        status: "queued",
        // P9 open-tracking (ratifica utente 2026-12-28): random v4, never the
        // row uuid (v7 time-ordered, partially guessable) — the mail deep-link
        // carries it as `?oc=` and the owner-only landing records the FIRST
        // open as the final delivery bubble.
        tracking_token: randomUUID(),
      } as never);
      setImmediate(() => {
        void this.sweep().catch((error) => logger.warn(`sweep kick failed: ${error?.message ?? error}`, { tags: ["generation-worker"] }));
      });
      return uuid;
    });
  }

  /** Drain queued work. Idempotent and safe under concurrency of one: the
   *  status flip to `taken` is the claim. Stale-taken reclaim is deliberately
   *  absent in T3 — the attempts cap bounds the damage, the audit shows the
   *  truth. */
  async sweep(): Promise<void> {
    return runWithSession(actorSession(MACHINE_ACTOR), async () => {
      const queued = (await this.svc.query<GenerationRequestEntity>(null, {
        filters: [Filter.fieldValue(field(GenerationRequestEntity, "status"), "=", "queued")],
      })) as unknown as Array<{ uuid: string; template_uuid?: string; payload: Record<string, unknown>; attempts: number; version: number | bigint; requester_user_uuid?: string | null }>;
      for (const row of queued.slice(0, SWEEP_BATCH)) {
        await this.processOne(row).catch(async (error) => {
          logger.warn(`generation ${row.uuid} failed: ${error?.message ?? error}`, { tags: ["generation-worker"] });
        });
      }
    });
  }

  private async processOne(row: { uuid: string; template_uuid?: string; payload: Record<string, unknown>; attempts: number; version: number | bigint; requester_user_uuid?: string | null }): Promise<void> {
    const started = Date.now();
    // Optimistic-lock chaining (dal doctrine: version is always the
    // caller-observed value): the claim carries the version read in the
    // sweep query, every later write chains the version the PREVIOUS write
    // returned — the row is never written blind.
    const claimed = (await this.svc.update(row.uuid, { version: BigInt(row.version), status: "taken", taken_at: new Date(), attempts: row.attempts + 1 } as never)) as { version: number | bigint };
    const chainVersion = (): { version: bigint } => ({ version: BigInt(claimed.version) });
    // The single staged log row for this generation — born at accept, found
    // by request correlation. The update chain observes optimistic locking
    // exactly like the request row: every write chains the version the
    // PREVIOUS write returned.
    const logRow = (await this.svcFor(GenerationLogEntity as never).find<{ uuid: string; version: number | bigint; tracking_token?: string | null }>(
      [Project.field(field(GenerationLogEntity, "uuid")), Project.field(field(GenerationLogEntity, "version")), Project.field(field(GenerationLogEntity, "tracking_token"))],
      { filters: [Filter.fieldValue(field(GenerationLogEntity, "request_uuid"), "=", row.uuid)], throwIfNotFound: false },
    )) as { uuid: string; version: number | bigint; tracking_token?: string | null } | null;
    let logVersion = logRow ? BigInt(logRow.version) : null;
    const updateLog = async (body: Record<string, unknown>): Promise<void> => {
      if (!logRow || logVersion === null) return;
      const updated = (await this.svcFor(GenerationLogEntity as never).update(logRow.uuid, { version: logVersion, ...body } as never)) as { version: number | bigint };
      logVersion = BigInt(updated.version);
    };
    await updateLog({ status: "taken" });
    try {
      if (!row.template_uuid) throw new Error("generation request carries no template_uuid");
      const template = await this.svcFor(DocumentTemplateEntity as never).find<{ uuid: string; source_object_uuid?: string; source_sha256?: string; code: string; assembly?: string; document_class?: string | null }>(
        [
          Project.field(field(DocumentTemplateEntity, "uuid")),
          Project.field(field(DocumentTemplateEntity, "source_object_uuid")),
          Project.field(field(DocumentTemplateEntity, "source_sha256")),
          Project.field(field(DocumentTemplateEntity, "code")),
          Project.field(field(DocumentTemplateEntity, "assembly")),
          Project.field(field(DocumentTemplateEntity, "document_class")),
        ],
        { filters: [Filter.fieldValue(field(DocumentTemplateEntity, "uuid"), "=", row.template_uuid)], throwIfNotFound: false },
      );
      // Export payloads (P8): the layout template is OWNER truth pulled over
      // the signed internal channel at render time — the blaise-side template
      // row is the nominal envelope (identity, document class), its source is
      // never consumed. Typst payloads: source re-read from avalon as always.
      if (!template) throw new Error(`template ${row.template_uuid} not found — the row the request references does not exist`);
      const isExport = isEntityExportPayload(row.payload);
      if (!isExport && !template.source_object_uuid) throw new Error(`template ${row.template_uuid} carries no deposited source`);
      const sourceBytes = template.source_object_uuid ? await this.files.downloadBytes(template.source_object_uuid) : Buffer.alloc(0);
      const source = sourceBytes.toString("utf8");
      await updateLog({ status: "rendering" });
      // Federation hook (P5 — the template decides, the brick assembles):
      // a template carrying an `assembly` key consumes platform truth the
      // CALLER can never supply — the fleet self-declared census, shaped by
      // the brick-internal assembler of that name. The vocabulary is closed:
      // unknown keys fail the generation loudly, never silently skip.
      let federationInput = "null";
      if (template.assembly && !isEntityExportPayload(row.payload)) {
        if (template.assembly !== "registry-federation" || !this.federationAssembler) {
          throw new Error(`unknown assembler vocabulary key: ${template.assembly}`);
        }
        federationInput = extJsonStringify(await this.federationAssembler.assemble());
      }
      // Artifact production — TWO engines, one custody/delivery pipeline.
      // The payload discriminator decides: `kind:"entity_export"` is the P8
      // choreography (Blaise pulls the rows from the owner and renders the
      // export template); anything else is the typst compile path. Both
      // produce the same artifact triple — bytes/mime/extension — and share
      // everything downstream: delivery, log truth, notification, custody.
      let artifact: { bytes: Buffer; mime: string; extension: string };
      if (isEntityExportPayload(row.payload)) {
        const descriptor = row.payload;
        const ownerRows = (await this.svcFor(ServiceRegistryRefEntity as never).query(null, {
          filters: [
            Filter.fieldValue(field(ServiceRegistryRefEntity, "code"), "=", descriptor.service),
            Filter.fieldValue(field(ServiceRegistryRefEntity, "status"), "=", "online"),
          ],
        })) as unknown as Array<{ base_url?: string }>;
        if (!ownerRows[0]?.base_url) {
          throw new Error(`export owner '${descriptor.service}' carries no ONLINE instance in the mesh census — the pull has no destination`);
        }
        // Instances are interchangeable by production construction — the pull
        // iterates the online census until one serves, the exact scan-pull
        // symmetric (see below): a mixed-version dev mesh simply means the
        // first row may not carry the internal doors yet. Every non-serving
        // answer (transport failure, 404 door-missing) advances to the next
        // candidate; a serving instance's own error is the honest failure.
        let rendered: Awaited<ReturnType<typeof renderEntityExport>> | null = null;
        let lastPullError: unknown = null;
        for (const candidate of ownerRows) {
          try {
            rendered = await renderEntityExport(descriptor, candidate.base_url as string, sourceBytes);
            break;
          } catch (error) {
            lastPullError = error;
          }
        }
        if (!rendered) throw lastPullError instanceof Error ? lastPullError : new Error(String(lastPullError));
        artifact = { bytes: rendered.bytes, mime: rendered.mime, extension: rendered.extension };
      } else {
        // P8/M7 — reference hydration: payloads carry REFERENCES, never heavy
        // content (dottrina file + metadata-only generation contract). A
        // `scan_ref` in the payload means the scan truth was custodied by the
        // owning brick (bedivere) at deposit time; Blaise pulls the bytes
        // back over the signed machine-to-machine channel — the exact
        // symmetric of the entity-export pull — evaluated AS the depositor
        // whose serialized context travels in payload.user_headers. The
        // hydrated scan lives ONLY in memory for the compile: the persisted
        // payload stays reference-only forever. Instances are interchangeable
        // by production construction, so the pull iterates the online census
        // until one serves — a mixed-version dev mesh simply means the first
        // row may not carry the door yet.
        const scanRef = (row.payload as { scan_ref?: { object_uuid?: unknown } } | null)?.scan_ref;
        if (scanRef && typeof scanRef.object_uuid === "string") {
          const ownerRows = (await this.svcFor(ServiceRegistryRefEntity as never).query(null, {
            filters: [
              Filter.fieldValue(field(ServiceRegistryRefEntity, "code"), "=", "bedivere"),
              Filter.fieldValue(field(ServiceRegistryRefEntity, "status"), "=", "online"),
            ],
          })) as unknown as Array<{ base_url?: string }>;
          const userHeaders = (row.payload as { user_headers?: Record<string, string> }).user_headers ?? {};
          let scanBytes: Buffer | null = null;
          let lastError: unknown = null;
          for (const owner of ownerRows) {
            if (!owner.base_url) continue;
            try {
              const pullResp = await internalFetch(`${owner.base_url}/api/v1/internal/compliance-scan-pull`, {
                method: "POST",
                headers: { ...userHeaders, "content-type": "application/json" },
                body: extJsonStringify({ object_uuid: scanRef.object_uuid }),
              });
              if (!pullResp.ok) {
                lastError = new Error(`scan pull from ${owner.base_url}: HTTP ${pullResp.status}`);
                continue;
              }
              scanBytes = Buffer.from(await pullResp.arrayBuffer());
              break;
            } catch (err) {
              lastError = err;
            }
          }
          if (!scanBytes) {
            throw new Error(
              `scan_ref hydration impossible: no online bedivere instance served object ${scanRef.object_uuid} — last error: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
            );
          }
          (row.payload as Record<string, unknown>).scan = extJsonParse(scanBytes.toString("utf8"));
        }
        const pdf = this.compiler.pdf(
          { mainFileContent: source, inputs: { payload: extJsonStringify(row.payload ?? {}), federation: federationInput } },
          { pdfStandard: PdfStandard.A_2b },
        );
        artifact = { bytes: Buffer.from(pdf), mime: "application/pdf", extension: "pdf" };
      }
      const artifactBytes = artifact.bytes;
      // Delivery (T4 — "il documento deve essere AVUTO"): a generation asked
      // FOR a user lands in that user's personal drive under Downloads/ —
      // owner-stamped so the recipient reads it through the ordinary user
      // surface. The key is human-shaped and date-stamped: re-generating the
      // same document the same day mints a new VERSION of the same object
      // (ratified avalon versioning — replace plus history), which is exactly
      // the compliance semantics a re-generated registry wants. A generation
      // without recipient stays in the brick staging drive — a declared
      // channel of its own, never a silent fallback.
      let uploaded: { object_uuid: string; version_uuid: string };
      let deliveryChannel: string;
      let deliveryState: string;
      let deliveredFileName: string | null = null;
      let deliveredKey: string | null = null;
      await updateLog({ status: "delivering" });
      if (row.requester_user_uuid) {
        const day = new Date().toISOString().slice(0, 10);
        // Export payloads name the entity, not the envelope — the file in the
        // user drive says what it contains (customer-export-2026-12-27.csv),
        // never the machinery name.
        deliveredFileName = isExport && typeof (row.payload as { entity?: unknown }).entity === "string"
          ? `${(row.payload as { entity: string }).entity}-export-${day}.${artifact.extension}`
          : `${template.code}-${day}.${artifact.extension}`;
        deliveredKey = `Downloads/${deliveredFileName}`;
        uploaded = await this.files.uploadBytesForUser(row.requester_user_uuid, deliveredKey, artifactBytes, artifact.mime);
        deliveryChannel = "user-drive";
        deliveryState = "delivered";
      } else {
        uploaded = await this.files.uploadBytes(`generated/${row.uuid}.${artifact.extension}`, artifactBytes, artifact.mime);
        deliveryChannel = "brick-drive-staging";
        deliveryState = "staged";
      }
      const duration = Date.now() - started;
      // Completion truth lands on the SAME staged row — the sha of the bytes
      // ACTUALLY rendered (never the boot-time row sha: after an avalon edit
      // the two diverge by design), the object identity, the explorer path
      // the user clicks through.
      await updateLog({
        status: "done",
        template_sha256: createHash("sha256").update(sourceBytes).digest("hex"),
        output_object_uuid: uploaded.object_uuid,
        delivery_channel: deliveryChannel,
        delivery_state: deliveryState,
        file_path: deliveredKey,
        bytes: BigInt(artifactBytes.length),
        duration_ms: duration,
      });
      await this.svc.update(row.uuid, { ...chainVersion(), status: "done", finished_at: new Date() } as never);
      // R.1 notification chain — after the delivery truth is durable. Fire-and-
      // forget inside the notifier: herald owns the pipeline, a publish failure
      // never fails the generation (the document is already in the drive).
      if (deliveryChannel === "user-drive" && row.requester_user_uuid && deliveredFileName && this.notifier) {
        void this.notifier
          .notifyDocumentReady({
            recipient_user_uuid: row.requester_user_uuid,
            file_name: deliveredFileName,
            generated_at: new Date(),
            request_uuid: row.uuid,
            actor: MACHINE_ACTOR,
            file_path: deliveredKey,
            tracking_token: logRow?.tracking_token ?? null,
          })
          .catch((error) => logger.warn(`notification step failed: ${error?.message ?? error}`, { tags: ["generation-worker"] }));
      }
      // P6 dual custody (ratifiche D1-A/D2-A): compliance-class documents
      // carry a second archive copy custodied by bedivere. Fire-and-forget
      // exactly like the notifier — the user copy is already delivered
      // truth — but the emission outcome ALWAYS lands on custody_state:
      // 'emitted' or 'failed' (oversize/publish failure), never silent.
      if (template.document_class === "compliance" && logRow) {
        const custodyFileName = deliveredFileName ?? `${row.uuid}.pdf`;
        void publishCustodyDeposit(
          {
            generation_log_uuid: logRow.uuid,
            template_code: template.code,
            document_class: template.document_class as string,
            requester_user_uuid: row.requester_user_uuid ?? null,
            file_name: custodyFileName,
            pdfBytes: artifactBytes,
            generated_at: new Date(),
          },
          async (state) => updateLog({ custody_state: state }),
        ).catch((error) => logger.warn(`custody emission step failed: ${error?.message ?? error}`, { tags: ["generation-worker"] }));
      }
      logger.info(`generation ${row.uuid} done: ${artifactBytes.length} bytes ${artifact.mime} in ${duration}ms → ${uploaded.object_uuid}`, { tags: ["generation-worker"] });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const attempts = row.attempts + 1;
      const terminal = attempts >= MAX_ATTEMPTS;
      await this.svc.update(row.uuid, {
        ...chainVersion(),
        status: terminal ? "failed" : "queued",
        error: message.slice(0, 500),
      } as never);
      // Failure truth on the SAME staged row: terminal → failed; a requeued
      // attempt honestly reads queued again (the user sees the retry as the
      // work going back to the queue, never as a duplicated log line).
      await updateLog({
        status: terminal ? "failed" : "queued",
        delivery_state: "error",
        duration_ms: Date.now() - started,
        error: message.slice(0, 1000),
      });
      if (!terminal) {
        logger.debug(`generation ${row.uuid} requeued (attempt ${attempts}/${MAX_ATTEMPTS}): ${message}`, { tags: ["generation-worker"] });
      } else {
        logger.warn(`generation ${row.uuid} terminally failed after ${attempts} attempts: ${message}`, { tags: ["generation-worker"] });
      }
    }
  }
}
