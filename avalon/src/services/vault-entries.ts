/**
 * Vault entry write surface — the ONE governed way a secret is born or
 * rotated (arch-vault-kms V3, user-ratified design D-V3-1/2/4/5).
 *
 * Doctrine: write IS rotation — versioning is rotation, so there is exactly
 * one write operation, never separate create/rotate paths. The plaintext is
 * sealed BEFORE the DAL write via the booted VaultSecrets instance
 * (`sealForWrite` — the custody invariants stay single-sourced in the sdk);
 * the INSERT itself rides the governed entity create so @AuditTrail
 * produces the fact-of-change audit row (writeMode:"only" redaction —
 * values never, not even ciphertext). Post-commit the service publishes
 * `vault.rotated` and the fleet converges through the subscriber every
 * service already owns — no restart, no manual flush.
 *
 * The naked entity create/update is physically unregistered on the route
 * surface (s3_credential precedent): this method is the ONLY birth a vault
 * entry can have outside boot-time migration.
 */
import { DomainService, Filter, Project, Sort, field } from "@primebrick/dal-pg";
import { NatsClient, peekVaultSecrets, VAULT_ROTATED_SUBJECT, logger } from "@primebrick/sdk";
import { entityActor } from "../db/entity-repo.js";
import { VaultEntryEntity } from "../domain/entities/vault_entry_entity.js";
import { vaultEntryMeta } from "../modules/catalog/metas.js";

export class VaultEntryError extends Error {
  constructor(
    public status: number,
    internalCode: string,
    message: string,
  ) {
    super(message);
    this.name = "VaultEntryError";
    this.internal_code = internalCode;
  }
  internal_code: string;
}

/** Closed key shape — mirrors VaultSecrets.assertKey: lowercase snake,
 *  the same grammar the boot declarations use, so no surface-written key
 *  can ever be unreachable by the consumers' own contract. */
const KEY_SHAPE = /^[a-z][a-z0-9_]{1,199}$/;
const SCOPE_SHAPE = /^[a-z][a-z0-9_]{0,99}$/;

export class VaultEntriesService extends DomainService<VaultEntryEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: VaultEntryEntity,
      actor: entityActor,
      list: {
        meta: vaultEntryMeta,
        defaultSort: { key: "updated_at", dir: "desc" },
        // The dict-shape browse (arch-object-storage S-VAULT, ratified shape
        // arch-vault-kms:329 "una riga per key"): the DEFAULT list answers
        // what the operator asks — which secrets exist and in what state —
        // so it carries CURRENT revisions only. History never disappears:
        // when the caller drills into one key (equality filter on `key`)
        // the answer is the full immutable revision chain — the audit truth.
        // extraFilters is the sanctioned seam: server-side injection through
        // the DSL itself, never a client convention — every consumer of this
        // list gets the dict shape by construction.
        extraFilters: (q) => {
          const conditions = (q.filters ?? []) as { field?: string; op?: string }[];
          const drillsIntoKey = conditions.some((c) => c.field === "key" && (c.op === "=" || c.op === "IS"));
          if (drillsIntoKey) return [];
          return [Filter.fieldValue(field(VaultEntryEntity, "current"), "=", true)];
        },
      },
    });
  }

  /** Write a new revision of a secret — the single birth/rotation operation.
   *  Returns the allocated revision. The plaintext never leaves memory:
   *  what reaches the DAL is the envelope ciphertext only. */
  async writeEntry(input: {
    key: string;
    plaintext: string;
    scope?: string;
    actor: string;
  }): Promise<{ revision: number }> {
    const scope = input.scope ?? "global";
    if (!KEY_SHAPE.test(input.key)) {
      throw new VaultEntryError(400, "VAULT_KEY_SHAPE", `key '${input.key}' violates the vault key grammar (lowercase snake_case) — a key outside the grammar would be unreachable by the consumers' own declarations`);
    }
    if (!SCOPE_SHAPE.test(scope)) {
      throw new VaultEntryError(400, "VAULT_SCOPE_SHAPE", `scope '${scope}' violates the vault scope grammar (lowercase snake_case)`);
    }
    if (input.plaintext.length === 0 || input.plaintext.length > 4096) {
      throw new VaultEntryError(400, "VAULT_VALUE_SHAPE", "the secret value must be 1-4096 chars — empty secrets are dead machines, oversized ones are not secrets");
    }

    const vault = peekVaultSecrets();
    if (!vault) {
      throw new VaultEntryError(500, "VAULT_UNAVAILABLE", "the vault custody is not booted in this service — writes are impossible by construction, never degraded to plaintext");
    }
    // Sealing FIRST — the plaintext never touches the DAL layer.
    const sealed = await vault.sealForWrite({ key: input.key, plaintext: input.plaintext, scope });

    // Revision allocation with race retry — concurrent writers race on the
    // (scope, key, revision) unique constraint; the loser re-reads the
    // winner's row and retries once, the custody-write precedent shape.
    for (let attempt = 0; attempt < 2; attempt++) {
      // Aggregate projection — exactly one row always (MAX over the empty
      // set is NULL → COALESCE 0), so `find` rowcount semantics hold by
      // construction and no sorting/limit dance is needed.
      const cur = await this.svcFor(VaultEntryEntity as never).find<{ maxrev: number | bigint | null }>(
        [Project.expr("COALESCE(MAX(revision), 0)", "maxrev")],
        {
          filters: [
            Filter.fieldValue(field(VaultEntryEntity, "scope"), "=", scope),
            Filter.fieldValue(field(VaultEntryEntity, "key"), "=", input.key),
          ],
        } as never,
      );
      const revision = Number(cur?.maxrev ?? 0) + 1;
      try {
        // One governed transaction (bytepath precedent): the current-flag
        // maintenance rides the SAME commit as the rotation insert, so the
        // dict invariant can never observe a half-written state. ORDER IS
        // PHYSICS: siblings switch off BEFORE the new current row exists —
        // the vault_entries_one_current_per_key partial unique index rejects
        // the transient overlap the reverse order would create.
        await this.svc.transaction(async (repo) => {
          const siblings = await this.svcFor(VaultEntryEntity as never).query<{ uuid: string; version: number | bigint }>(null, {
            filters: [
              Filter.fieldValue(field(VaultEntryEntity, "scope"), "=", scope),
              Filter.fieldValue(field(VaultEntryEntity, "key"), "=", input.key),
              Filter.fieldValue(field(VaultEntryEntity, "current"), "=", true),
            ],
          } as never);
          for (const s of siblings ?? []) {
            await repo.update(VaultEntryEntity, { uuid: s.uuid, version: BigInt(s.version), current: false } as never, { actor: input.actor });
          }
          await repo.add(VaultEntryEntity, {
            scope,
            key: input.key,
            revision,
            ciphertext: sealed.ciphertext,
            current: true,
          } as never, { actor: input.actor });
        });
        // Post-commit convergence — metadata-only hint, never the value:
        // every service reloads through its own custody read path.
        await NatsClient.publish(VAULT_ROTATED_SUBJECT, {
          key: input.key,
          scope,
          revision,
          actor: input.actor,
        }).catch((err) => {
          // The write is committed — a lost hint degrades convergence to the
          // next restart, never correctness of the stored material. Loud log,
          // never a rollback illusion.
          logger.error("vault.rotated publish failed — convergence deferred to next boot", { tags: ["core"], error: err });
        });
        return { revision };
      } catch (error) {
        const message = (error as Error).message ?? "";
        const isRace = message.includes("duplicate key") || message.includes("unique constraint");
        if (!isRace || attempt === 1) throw error;
      }
    }
    throw new Error("unreachable — vault entry write retry loop");
  }

  /** The rotation-history chain of one key (arch-object-storage S-VAULT G3)
   *  — the immutable append-only rows ARE the audit: every revision with
   *  who/when, newest first. The projection is deliberately narrow and can
   *  never carry material: ciphertext is writeMode:"only" (excluded from
   *  SQL projections by construction) and no plaintext exists anywhere. */
  async readHistory(input: {
    key: string;
    scope?: string;
  }): Promise<{ uuid: unknown; scope: unknown; key: unknown; revision: unknown; current: unknown; created_by: unknown; created_at: unknown }[]> {
    const scope = input.scope ?? "global";
    const rows = await this.svcFor(VaultEntryEntity as never).query<Record<string, unknown>>(null, {
      filters: [
        Filter.fieldValue(field(VaultEntryEntity, "scope"), "=", scope),
        Filter.fieldValue(field(VaultEntryEntity, "key"), "=", input.key),
      ],
      sorting: [Sort.by(field(VaultEntryEntity, "revision"), "DESC")],
      limit: 200,
    } as never);
    return (rows ?? []).map((r) => ({
      uuid: r.uuid,
      scope: r.scope,
      key: r.key,
      revision: r.revision,
      current: r.current,
      created_by: r.created_by,
      created_at: r.created_at,
    }));
  }
}
