/**
 * trust-registry — the signed write-path and verified read-path of the two
 * certification registries (wave-3, arch-module-certification.md §9.3):
 *
 *   trusted_author_keys — author public keys the operator of THIS
 *     installation decided to trust (vendor, dev, third parties).
 *   installed_bricks — modules actually installed here, with the accepted
 *     artifact hash. Closes the copy attack: a genuine artifact is not
 *     secret, so author trust alone would let an attacker run a genuine
 *     brick nobody ever installed.
 *
 * Every row carries row_signature — ed25519 over the canonical JSON of its
 * content fields, signed with the registry key derived from the mesh root
 * (never stored). A row inserted or mutated by hand through the shared
 * database credential cannot carry a valid signature: the read-path treats
 * it as inexistent and surfaces the corruption. This is the ratified
 * doctrine: cryptographic integrity, never database roles.
 *
 * Ports shape (same pattern as the genesis engine): the registry logic is
 * transport-agnostic — galahad wires the real pool + mesh-derived keys at
 * runtime, spec/tooling drives the SAME write-path with its own adoption
 * of the mesh root. One signing truth, zero duplication.
 *
 * standards-exempt: getPool — custody-plane registries are physical infra
 * (never entities), raw parameterized SQL is the sanctioned seam, coherent
 * with the custody tables precedent (kms-runtime.ts).
 */

import { randomUUID } from "node:crypto";
import { logger, signRowContent, verifyRowContent } from "@primebrick/sdk";
import { getDal } from "../db/dal.js";
import { deriveCertificationKeys } from "./cert-issuance.js";

// ─── row shapes — content fields pinned, everything else excluded ────────
export interface TrustedAuthorRow {
  uuid: string;
  author_label: string;
  public_key: string;
  fingerprint: string;
  trust_level: string;
  status: string;
  row_signature: string;
}

export interface InstalledBrickRow {
  uuid: string;
  module_code: string;
  artifact_hash: string;
  installed_by: string;
  row_signature: string;
}

const AUTHOR_CONTENT_FIELDS = ["uuid", "author_label", "public_key", "fingerprint", "trust_level", "status"] as const;
const BRICK_CONTENT_FIELDS = ["uuid", "module_code", "artifact_hash", "installed_by"] as const;

function pickContent(row: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) out[f] = row[f];
  return out;
}

// ─── ports — the injected substrate ──────────────────────────────────────
export interface RegistryPorts {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  registrySeed: Uint8Array;
  registryPublicRaw: Uint8Array;
}

export interface VerifiedRead<T> {
  valid: T[];
  corruptCount: number;
}

export function makeTrustRegistry(ports: RegistryPorts) {
  return {
    // ─── write-path — every mutation is signed at write time ──────────
    async addTrustedAuthor(input: {
      author_label: string;
      public_key: string;
      fingerprint: string;
      trust_level: "vendor" | "author" | "dev";
    }): Promise<TrustedAuthorRow> {
      const uuid = randomUUID();
      const content = {
        uuid,
        author_label: input.author_label,
        public_key: input.public_key,
        fingerprint: input.fingerprint,
        trust_level: input.trust_level,
        status: "active",
      };
      const rowSignature = await signRowContent(content, ports.registrySeed);
      await ports.query(
        `INSERT INTO galahad.trusted_author_keys (uuid, author_label, public_key, fingerprint, trust_level, status, row_signature)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [uuid, content.author_label, content.public_key, content.fingerprint, content.trust_level, content.status, rowSignature],
      );
      logger.done(`trusted author registered: ${input.author_label} (${input.fingerprint.slice(0, 16)}…)`, {
        tags: ["kms", "certification"],
      });
      return { ...content, row_signature: rowSignature };
    },

    async revokeTrustedAuthor(fingerprint: string): Promise<boolean> {
      const res = await ports.query(
        `SELECT uuid, author_label, public_key, fingerprint, trust_level, status FROM galahad.trusted_author_keys WHERE fingerprint = $1`,
        [fingerprint],
      );
      if (res.rows.length === 0) return false;
      const row = res.rows[0];
      const content = { ...pickContent(row, AUTHOR_CONTENT_FIELDS), status: "revoked" };
      const rowSignature = await signRowContent(content, ports.registrySeed);
      await ports.query(
        `UPDATE galahad.trusted_author_keys SET status = 'revoked', row_signature = $2, updated_at = now() WHERE uuid = $1`,
        [row.uuid, rowSignature],
      );
      logger.done(`trusted author REVOKED: ${row.author_label} (${fingerprint.slice(0, 16)}…)`, {
        tags: ["kms", "certification"],
      });
      return true;
    },

    async installBrick(input: {
      module_code: string;
      artifact_hash: string;
      installed_by: string;
    }): Promise<InstalledBrickRow> {
      const uuid = randomUUID();
      const content = {
        uuid,
        module_code: input.module_code,
        artifact_hash: input.artifact_hash,
        installed_by: input.installed_by,
      };
      const rowSignature = await signRowContent(content, ports.registrySeed);
      await ports.query(
        `INSERT INTO galahad.installed_bricks (uuid, module_code, artifact_hash, installed_by, row_signature)
         VALUES ($1,$2,$3,$4,$5)`,
        [uuid, content.module_code, content.artifact_hash, content.installed_by, rowSignature],
      );
      logger.done(`brick install registered: ${input.module_code} (artifact ${input.artifact_hash.slice(0, 16)}…)`, {
        tags: ["kms", "certification"],
      });
      return { ...content, row_signature: rowSignature };
    },

    /** Delete-side write-path — revocation/uninstall are mutations like any
     *  other: rows physically leave the registry (the audit of the ACT is
     *  the ceremony ledger / enrollment audit, never the registry itself). */
    async removeTrustedAuthor(fingerprint: string): Promise<void> {
      await ports.query(`DELETE FROM galahad.trusted_author_keys WHERE fingerprint = $1`, [fingerprint]);
    },
    async uninstallBrick(moduleCode: string): Promise<void> {
      await ports.query(`DELETE FROM galahad.installed_bricks WHERE module_code = $1`, [moduleCode]);
    },

    // ─── read-path — verification is mandatory, corrupt rows die ───────
    async readTrustedAuthors(): Promise<VerifiedRead<TrustedAuthorRow>> {
      const res = await ports.query(
        `SELECT uuid, author_label, public_key, fingerprint, trust_level, status, row_signature FROM galahad.trusted_author_keys`,
      );
      const valid: TrustedAuthorRow[] = [];
      let corruptCount = 0;
      for (const row of res.rows as unknown as TrustedAuthorRow[]) {
        const content = pickContent(row as unknown as Record<string, unknown>, AUTHOR_CONTENT_FIELDS);
        const ok = await verifyRowContent(content, row.row_signature, ports.registryPublicRaw);
        if (ok) {
          valid.push(row);
        } else {
          corruptCount++;
          logger.error("SECURITY: trusted_author_keys row fails signature verification — treated as inexistent (hand-forged or corrupted row in the shared-credential perimeter)", {
            tags: ["kms", "certification", "security"],
            uuid: row.uuid,
            fingerprint: row.fingerprint,
          });
        }
      }
      return { valid, corruptCount };
    },

    async readInstalledBricks(): Promise<VerifiedRead<InstalledBrickRow>> {
      const res = await ports.query(
        `SELECT uuid, module_code, artifact_hash, installed_by, row_signature FROM galahad.installed_bricks`,
      );
      const valid: InstalledBrickRow[] = [];
      let corruptCount = 0;
      for (const row of res.rows as unknown as InstalledBrickRow[]) {
        const content = pickContent(row as unknown as Record<string, unknown>, BRICK_CONTENT_FIELDS);
        const ok = await verifyRowContent(content, row.row_signature, ports.registryPublicRaw);
        if (ok) {
          valid.push(row);
        } else {
          corruptCount++;
          logger.error("SECURITY: installed_bricks row fails signature verification — treated as inexistent (hand-forged or corrupted row in the shared-credential perimeter)", {
            tags: ["kms", "certification", "security"],
            uuid: row.uuid,
            module_code: row.module_code,
          });
        }
      }
      return { valid, corruptCount };
    },
  };
}

export type TrustRegistry = ReturnType<typeof makeTrustRegistry>;

/** Runtime wiring — galahad's own registry over the real pool and the
 *  mesh-derived keys. Used by the enrollment verifier; the seed/spec
 *  tooling builds its own instance over its own mesh adoption. */
export async function makeRuntimeTrustRegistry(): Promise<TrustRegistry> {
  const keys = await deriveCertificationKeys();
  // standards-exempt: getPool — physical infra registry access
  const pool = getDal().getPool();
  return makeTrustRegistry({
    query: (text, params) => pool.query(text, params) as Promise<{ rows: Record<string, unknown>[] }>,
    registrySeed: keys.registrySeed,
    registryPublicRaw: keys.registryPublicRaw,
  });
}
