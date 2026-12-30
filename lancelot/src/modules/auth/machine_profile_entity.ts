/**
 * `public.machine_profiles` — the machine twin of `user_profiles` (R3
 * iam-lane, design ratified 2026-12-29 in ai-plans/iam-ory-replaces-casdoor.md
 * "DESIGN R3 DEFINITIVO").
 *
 * The row IS the machine — a pre-registered external system, never
 * just-in-time provisioned: a machine nobody registered is rejected at
 * composition, the ghost-user defect dies there. Credentials are typed
 * attributes of the row, 1:1 per type per machine:
 *
 * - `hydra_client_id` — the STRONG credential binding: the OAuth
 *   client_credentials client lives in hydra (the secret never here);
 *   provisioning is an orchestrated act (client + row + secret shown once),
 *   never a CRUD insert.
 * - `static_key_hash` / `static_key_prefix` — the WEAK webhook credential:
 *   SHA-256 lookup selector + display prefix, never the key itself. Honored
 *   ONLY at routes declaring `auth: "api_key"` (the webhook ingress) —
 *   never at the user/machine API frontier, by law of the verifier.
 *
 * `permissions` carries the machine's RBAC grants directly on the row — the
 * same grammar users carry through roles. `is_system` marks god-mode system
 * integrations (the actor resolves system-class). Audit actors are the
 * namespaced string `machine:<uuid>` — collision with the people plane is
 * impossible by construction, never by chance.
 *
 * Auditable (version + audit stamps) but NOT deletable — no `deleted_at`;
 * revocation is `is_active = false` or hard delete (the audit trail
 * tolerates dead actor references by polymorphic-actor doctrine).
 */

import type { UUID } from "@primebrick/dal-pg";
import {
  Column,
  Entity,
  PublicEntity,
  Key,
  Unique,
  EntityBase,
  Auditable,
  AuditTrail,
} from "@primebrick/dal-pg";

@PublicEntity("machine_profiles")
@AuditTrail()
export class MachineProfileEntity
  extends Auditable(EntityBase) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ length: 100, nullable: false })
  name: string;

  @Column({ nullable: true })
  description?: string | null;

  /** 1:1 binding to the hydra OAuth client — the strong credential. */
  @Unique()
  @Column({ nullable: true })
  hydra_client_id?: string | null;

  /** SHA-256 of the presented webhook key — the lookup selector, never the key. */
  @Unique()
  @Column({ nullable: true })
  static_key_hash?: string | null;

  @Column({ length: 20, nullable: true })
  static_key_prefix?: string | null;

  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'[]'::jsonb" })
  permissions!: string[];

  @Column({ pgType: "boolean", nullable: false, defaultSql: "false" })
  is_system!: boolean;

  @Column({ pgType: "boolean", nullable: false, defaultSql: "false" })
  is_active!: boolean;

  @Column({ nullable: true, jsType: "instant" })
  expires_at?: Date | null;
}
