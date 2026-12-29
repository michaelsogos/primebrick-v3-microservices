/**
 * template-sync — boot-time deposit of the brick's template build artifacts
 * into its own avalon drive (`protected-blaise`, key prefix `templates/`).
 *
 * Ratified flow: REGISTER first (the brick exists in the mesh), then deposit
 * — `createMicroservice` runs onReady after registration, so this service is
 * invoked there. Synchronous at boot per ratifica: if the deposit fails the
 * boot fails visibly — a renderer without its templates is a broken brick,
 * never a degraded one.
 *
 * Idempotency is physical: sha256 of the local artifact vs the persisted
 * `source_sha256` on the entity row — unchanged templates skip the upload,
 * so a boot NEVER births endless avalon versions. Changed templates upload
 * at the same key — avalon's ratified versioning turns them into the next
 * version of the SAME object, and the entity row keeps pointing at the
 * stable object identity while avalon keeps the whole chain.
 *
 * The typst SOURCE never lives in PG (file doctrine) — the row carries
 * `source_object_uuid` as a trace; renders re-read the source from avalon at
 * render time, so an edit deposited in avalon becomes live without restart.
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, basename } from "node:path";
import { DomainService, Filter, field, Project } from "@primebrick/dal-pg";
import { logger, runWithSession, extJsonParse } from "@primebrick/sdk";
import { DocumentTemplateEntity } from "../domain/entities/registry.js";
import { actorSession, entityActor } from "../db/entity-repo.js";
import type { AvalonFileClient } from "./avalon-file-client.js";

const TEMPLATES_DIR = join(process.cwd(), "templates");
const AVALON_KEY_PREFIX = "templates/";
const MACHINE_ACTOR = "system:blaise";

export class TemplateSyncService extends DomainService<DocumentTemplateEntity & Record<string, unknown>> {
  constructor(private readonly files: AvalonFileClient) {
    super({
      entity: DocumentTemplateEntity,
      actor: entityActor,
      list: { searchableKeys: [], filterableKeys: new Set() },
    });
  }

  /** Deposit every templates/*.typ build artifact. Returns the count of
   *  templates actually uploaded (changed or new) — zero on a warm reboot. */
  async depositAtBoot(): Promise<number> {
    return runWithSession(actorSession(MACHINE_ACTOR), async () => {
      if (!existsSync(TEMPLATES_DIR)) {
        throw new Error(`templates directory missing: ${TEMPLATES_DIR} — the build artifact set is incomplete`);
      }
      const files = readdirSync(TEMPLATES_DIR).filter((f) => f.endsWith(".typ")).sort();
      if (files.length === 0) {
        throw new Error(`no .typ templates in ${TEMPLATES_DIR} — a renderer without templates must not boot`);
      }
      let deposited = 0;
      for (const file of files) {
        const code = basename(file, ".typ");
        const bytes = readFileSync(join(TEMPLATES_DIR, file));
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        // Assembly sidecar (P5): `<code>.assembly.json` sits NEXT to the
        // build artifact and declares which brick-internal assembler the
        // template consumes at render time — artifact-colocated truth, never
        // a brick-side hardcoded mapping. The whitelist is closed: unknown
        // keys fail the boot loudly, a typo must never silently drop a
        // declaration the compliance document depends on.
        const sidecarPath = join(TEMPLATES_DIR, `${code}.assembly.json`);
        let assembly: string | null = null;
        let documentClass: string | null = null;
        if (existsSync(sidecarPath)) {
          const declared = extJsonParse(readFileSync(sidecarPath, "utf8")) as Record<string, unknown>;
          for (const key of Object.keys(declared)) {
            if (key !== "assembly" && key !== "document_class") throw new Error(`${code}.assembly.json carries unknown key: ${key} — the sidecar vocabulary is closed`);
          }
          // assembly is OPTIONAL (P7 widening): a template carrying only
          // document_class — the vpat precedent, payload-only data contract —
          // must never be forced to declare a federation it does not consume.
          // When present it stays a non-empty string — a typo is loud, never
          // a silent drop of the census a compliance document depends on.
          if (declared.assembly !== undefined && declared.assembly !== null) {
            if (typeof declared.assembly !== "string" || declared.assembly.length === 0) {
              throw new Error(`${code}.assembly.json: assembly must be a non-empty string when declared`);
            }
            assembly = declared.assembly;
          }
          // document_class (P6 ratifiche D1-A/D2-A): closed vocabulary in
          // code — 'compliance' triggers the dual-custody archive deposit.
          // Unknown values fail the boot loudly: a typo must never silently
          // strip a document of its legal custody.
          if (declared.document_class !== undefined && declared.document_class !== null) {
            if (declared.document_class !== "compliance") {
              throw new Error(`${code}.assembly.json: document_class must be 'compliance' — the vocabulary is closed, extension is a code change`);
            }
            documentClass = "compliance";
          }
        }
        const existing = await this.svc.find<{ uuid: string; version?: number | bigint; source_sha256?: string; source_object_uuid?: string; assembly?: string | null }>(null, {
          filters: [Filter.fieldValue(field(DocumentTemplateEntity, "code"), "=", code)],
          throwIfNotFound: false,
        });
        const assemblyDrift = (existing?.assembly ?? null) !== assembly;
        const classDrift = ((existing as { document_class?: string | null } | null)?.document_class ?? null) !== documentClass;
        if (existing?.source_sha256 === sha256 && existing?.source_object_uuid && !assemblyDrift && !classDrift) {
          logger.debug(`template unchanged, skip deposit: ${code}`, { tags: ["template-sync"] });
          continue;
        }
        if (existing?.source_sha256 === sha256 && existing?.source_object_uuid && (assemblyDrift || classDrift)) {
          // Source unchanged, declaration drifted — row-only update, never a
          // spurious avalon version of identical bytes.
          await this.svc.update(existing.uuid, { version: BigInt(existing.version ?? 0), assembly, document_class: documentClass } as never);
          logger.info(`template assembly declaration updated: ${code} → ${assembly ?? "(none)"}`, { tags: ["template-sync"] });
          continue;
        }
        const uploaded = await this.files.uploadBytes(`${AVALON_KEY_PREFIX}${file}`, bytes, "text/x-typst");
        if (existing) {
          await this.svc.update(existing.uuid, { version: BigInt(existing.version ?? 0), source_object_uuid: uploaded.object_uuid, source_sha256: sha256, assembly, document_class: documentClass } as never);
        } else {
          await this.svc.create({
            code,
            language_iso: "it-IT",
            name: code,
            description: `Deposited at boot from build artifact templates/${file}`,
            variables: {},
            source_object_uuid: uploaded.object_uuid,
            source_sha256: sha256,
            assembly,
            document_class: documentClass,
            enabled: true,
          } as never);
        }
        deposited++;
        logger.info(`template deposited: ${code} → object ${uploaded.object_uuid} (${bytes.length} bytes)`, { tags: ["template-sync"] });
      }
      // P8 — the entity-export envelope: a nominal template row for the async
      // export channel. NEVER carries a deposited source by design — the layout
      // template is owner-brick truth pulled over the signed internal channel
      // at render time (architettura ratificata 2026-12-27). The row exists so
      // accept() resolves the identity, the generation log names it, and the
      // file naming/document-class machinery has its anchor. Idempotent:
      // created once, never rewritten.
      const exportEnvelope = await this.svc.find<{ uuid: string }>(null, {
        filters: [Filter.fieldValue(field(DocumentTemplateEntity, "code"), "=", "entity-export")],
        throwIfNotFound: false,
      });
      if (!exportEnvelope) {
        await this.svc.create({
          code: "entity-export",
          language_iso: "en-GB",
          name: "Entity export (async document channel)",
          description:
            "Nominal envelope for P8 entity exports — the layout template is pulled from the owning brick at render time; this row intentionally carries no deposited source.",
          variables: {},
          enabled: true,
        } as never);
        logger.info("entity-export envelope template row created", { tags: ["template-sync"] });
      }
      return deposited;
    });
  }
}
