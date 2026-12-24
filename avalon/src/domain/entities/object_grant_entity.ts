/**
 * ObjectGrantEntity — avalon.object_grants: explicit audited row-level
 * grants — the ONLY break-glass path (no implicit admin content bypass).
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("object_grants", "avalon")
@AuditTrail()
export class ObjectGrantEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  // Target algebra (S-GRANTS, ratifiche utente 2026-12-20): exactly one of
  // object_uuid (a single file) or (namespace_uuid, prefix) — a virtual folder.
  // The XOR is enforced by the object_grants_target_xor_chk constraint.
  @Column({ pgType: "uuid", nullable: true })
  object_uuid?: UUID;

  @Column({ pgType: "uuid", nullable: true })
  namespace_uuid?: UUID;

  @Column({ nullable: true })
  prefix?: string;

  // grantee_type vocabulary: user / org / team — NEVER role (RBAC and ACL are
  // orthogonal pure). 'team' resolves when the orgs lane ships membership.
  @Column({ length: 16, nullable: false })
  grantee_type!: string;

  @Column({ nullable: false })
  grantee_id!: string;

  @Column({ pgType: "uuid", nullable: true })
  grantee_org_uuid?: UUID;

  @Column({ pgType: "text[]", nullable: false })
  rights!: string[];
}
