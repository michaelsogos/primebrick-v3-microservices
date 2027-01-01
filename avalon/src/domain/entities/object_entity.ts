/**
 * ObjectEntity — avalon.objects: logical versioned object identity.
 * Bytes never live here — physical addressing is on object_versions.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable, Calculated } from "@primebrick/dal-pg";

@Entity("objects", "avalon")
@AuditTrail()
export class ObjectEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  namespace_uuid!: UUID;

  @Column({ nullable: false })
  key!: string;

  @Column({ pgType: "uuid", nullable: true })
  owner_user_uuid?: UUID;

  @Column({ pgType: "uuid", nullable: true })
  org_uuid?: UUID;

  @Column({ length: 80, nullable: true })
  owning_module?: string;

  @Column({ length: 32, nullable: false, defaultSql: "'private'" })
  visibility!: string;

  @Column({ pgType: "uuid", nullable: true })
  current_version_uuid?: UUID;

  @Column({ jsType: "instant", nullable: true })
  retention_until?: Date;

  @Column({ length: 32, nullable: true })
  retention_mode?: string;

  @Column({ pgType: "boolean", nullable: false, defaultSql: "false" })
  legal_hold!: boolean;

  @Column({ length: 120, nullable: true })
  entity_table?: string;

  @Column({ pgType: "uuid", nullable: true })
  entity_uuid?: UUID;

  @Column({ pgType: "jsonb", nullable: false, defaultSql: "'{}'::jsonb" })
  metadata!: Record<string, unknown>;

  // ── drivex slice S: the bytepath projection becomes SQL (plan §2-S1) ──
  // The explorer's file facts were composed JS-side by the fork's listFolder
  // (full-namespace memory load + one version-chain query PER ROW). As
  // calculated columns the DAL projects them inside list/get and they are
  // sortable/filterable like physical columns by machine contract
  // (entity-service.ts — physical + calculated + aggregates are the sortable
  // universe). Dialects verified live on dev PG 2026-12-28 (plan §27 S-SQL).

  /** Basename of the key — the file's display identity (R7.3 law). */
  @Calculated(
    `substring({self}.key from '([^/]*)$')`,
    { pgType: "text", nullable: true },
  )
  name?: string;

  /** The folder prefix the key lives in — '' at the disk root. The folder
   *  filter target: exact equality selects exactly one level, never deeper. */
  @Calculated(
    `COALESCE(substring({self}.key from '^.*/'), '')`,
    { pgType: "text", nullable: false },
  )
  folder_path?: string;

  /** Byte size of the CURRENT version — null while the object carries no
   *  version yet (upload in flight, never a user-visible state). */
  @Calculated(
    `(SELECT v.size_bytes FROM avalon.object_versions v WHERE v.uuid = {self}.current_version_uuid)`,
    { pgType: "bigint", nullable: true },
  )
  size_bytes?: bigint;

  @Calculated(
    `(SELECT v.mime FROM avalon.object_versions v WHERE v.uuid = {self}.current_version_uuid)`,
    { pgType: "text", nullable: true },
  )
  mime?: string;

  @Calculated(
    `(SELECT v.scan_state FROM avalon.object_versions v WHERE v.uuid = {self}.current_version_uuid)`,
    { pgType: "text", nullable: true },
  )
  scan_state?: string;

  // The conviction facts (TIC 2027-01-01, D3: "hanno la motivazione o errore
  // specifico") — projected out of the current version's scan_detail jsonb,
  // the SAME facts the files-browser RPC projection carries on the shared-mode
  // surface. Structured, never pre-rendered: the FE humanizes in the user's
  // language. Null for every non-convicted row — the columns stay silent.
  @Calculated(
    `(SELECT v.scan_detail->>'invalid_class' FROM avalon.object_versions v WHERE v.uuid = {self}.current_version_uuid)`,
    { pgType: "text", nullable: true },
  )
  scan_class?: string;

  @Calculated(
    `(SELECT v.scan_detail->>'invalid_reason' FROM avalon.object_versions v WHERE v.uuid = {self}.current_version_uuid)`,
    { pgType: "text", nullable: true },
  )
  scan_reason?: string;

  @Calculated(
    `(SELECT v.scan_detail->>'claimed_format' FROM avalon.object_versions v WHERE v.uuid = {self}.current_version_uuid)`,
    { pgType: "text", nullable: true },
  )
  scan_claimed_format?: string;

  @Calculated(
    `(SELECT v.scan_detail->>'detected_format' FROM avalon.object_versions v WHERE v.uuid = {self}.current_version_uuid)`,
    { pgType: "text", nullable: true },
  )
  scan_detected_format?: string;

  /** Live version chain length (non-deleted) — index-backed count on
   *  object_versions_object_seq_uq, never an aggregate join (plan §27 S-DD). */
  @Calculated(
    `(SELECT count(*)::int FROM avalon.object_versions v WHERE v.object_uuid = {self}.uuid AND v.deleted_at IS NULL)`,
    { pgType: "int", nullable: false },
  )
  versions_count?: number;

  /** The type family of the file — closed vocabulary derived from the
   *  current version's mime (ordine utente 2027-01-01: colonna virtuale
   *  sortable che mostra l'icona del tipo). The icon lives in the badge
   *  declaration; sorting rides the family value by machine contract
   *  (calculated columns are the sortable universe). Null mime = null
   *  family — upload in flight, never a user-visible state. */
  @Calculated(
    `(SELECT CASE
      WHEN v.mime = 'application/pdf' THEN 'pdf'
      WHEN v.mime LIKE 'image/%' THEN 'image'
      WHEN v.mime LIKE 'video/%' THEN 'video'
      WHEN v.mime LIKE 'audio/%' THEN 'audio'
      WHEN v.mime IN ('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'text/csv') THEN 'spreadsheet'
      WHEN v.mime IN ('application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.ms-powerpoint') THEN 'presentation'
      WHEN v.mime IN ('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword') THEN 'document'
      WHEN v.mime LIKE 'text/%' THEN 'text'
      WHEN v.mime IN ('application/zip', 'application/x-tar', 'application/gzip', 'application/x-7z-compressed', 'application/x-rar-compressed') THEN 'archive'
      WHEN v.mime IN ('application/javascript', 'application/json', 'application/xml', 'text/javascript') THEN 'code'
      ELSE 'binary'
    END FROM avalon.object_versions v WHERE v.uuid = {self}.current_version_uuid)`,
    { pgType: "text", nullable: true },
  )
  file_type?: string;
}
