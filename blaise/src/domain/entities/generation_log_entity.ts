/**
 * GenerationLogEntity — blaise.generation_logs: the user-visible log page
 * surface (R.3 — Blaise-domain, never cross-domain writes). For every
 * generated document: which template and which exact source version/sha256
 * produced it, the avalon reference of the PDF in the user's drive, and
 * the mail delivery state. The PDF bytes never live here (file doctrine).
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("generation_logs", "blaise")
@AuditTrail()
export class GenerationLogEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: true })
  request_uuid?: UUID;

  /** The user the generation was requested FOR — the ownership truth of the
   *  user-visible surface (ratifica 2026-12-24: the log IS the user's view of
   *  their own processing requests). NULL for machine-initiated generations
   *  with no recipient — those are admin-visible only, never user surface. */
  @Column({ pgType: "uuid", nullable: true })
  owner_user_uuid?: UUID;

  /** Staged lifecycle status — the row is born at accept time as `queued`
   *  and updated in place through the real transitions (taken → rendering →
   *  delivering → done | failed). One row per generation, never per attempt. */
  @Column({ length: 32 })
  status!: string;

  /** Explorer path of the delivered document inside the recipient's personal
   *  drive (`Downloads/<template>-<day>.pdf`) — the deep-link truth the ELT
   *  cell carries. Written at delivery: in-flight rows honestly carry NULL
   *  because no file exists yet. */
  @Column({ nullable: true })
  file_path?: string;

  @Column({ pgType: "uuid", nullable: true })
  template_uuid?: UUID;

  @Column({ pgType: "int4", nullable: true })
  template_version?: number;

  @Column({ length: 64, nullable: true })
  template_sha256?: string;

  @Column({ pgType: "uuid", nullable: true })
  output_object_uuid?: UUID;

  @Column({ length: 32, nullable: true })
  delivery_channel?: string;

  @Column({ length: 32, nullable: true })
  delivery_state?: string;

  @Column({ pgType: "int4", nullable: true })
  page_count?: number;

  @Column({ jsType: "bigint", nullable: true })
  bytes?: bigint;

  @Column({ pgType: "int4", nullable: true })
  duration_ms?: number;

  @Column({ nullable: true })
  error?: string;

  /** Custody loud-channel state (P6): null for ordinary documents;
   *  'emitted' once the custody deposit has been published to bedivere;
   *  'failed' when the deposit could not even be emitted (oversize transport
   *  or publish failure) — visible in the generation surface, never silent. */
  @Column({ length: 20, nullable: true })
  custody_state?: string;

  /** Open-tracking magic code (P9 — ratifica utente 2026-12-28): a random
   *  unguessable token minted at row birth, carried by the mail deep-link as
   *  `?oc=<token>` — same mechanics as UTM campaign codes, never a magic
   *  link (the URL is ours and authentication is still required). Random v4
   *  by design: the row uuid is v7 time-ordered and partially guessable,
   *  never usable as a forgery barrier. NULL only for rows born before the
   *  P9 patch. */
  @Column({ pgType: "uuid", nullable: true })
  tracking_token?: UUID;

  /** The final delivery bubble (P9): the instant the owner first landed on
   *  the authenticated explorer through the tracked link. NULL = not yet
   *  opened — itself a reportistica/compliance fact (requested but never
   *  collected). Written once, never overwritten: the FIRST open is the
   *  delivery truth. */
  @Column({ jsType: "instant", nullable: true })
  opened_at?: Date;
}
