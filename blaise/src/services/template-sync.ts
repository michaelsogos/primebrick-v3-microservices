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
import { logger, runWithSession } from "@primebrick/sdk";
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
        const existing = await this.svc.find<{ uuid: string; source_sha256?: string; source_object_uuid?: string }>(null, {
          filters: [Filter.fieldValue(field(DocumentTemplateEntity, "code"), "=", code)],
          throwIfNotFound: false,
        });
        if (existing?.source_sha256 === sha256 && existing?.source_object_uuid) {
          logger.debug(`template unchanged, skip deposit: ${code}`, { tags: ["template-sync"] });
          continue;
        }
        const uploaded = await this.files.uploadBytes(`${AVALON_KEY_PREFIX}${file}`, bytes, "text/x-typst");
        if (existing) {
          await this.svc.update(existing.uuid, { source_object_uuid: uploaded.object_uuid, source_sha256: sha256 });
        } else {
          await this.svc.create({
            code,
            language_iso: "it-IT",
            name: code,
            description: `Deposited at boot from build artifact templates/${file}`,
            variables: {},
            source_object_uuid: uploaded.object_uuid,
            source_sha256: sha256,
            enabled: true,
          } as never);
        }
        deposited++;
        logger.info(`template deposited: ${code} → object ${uploaded.object_uuid} (${bytes.length} bytes)`, { tags: ["template-sync"] });
      }
      return deposited;
    });
  }
}
