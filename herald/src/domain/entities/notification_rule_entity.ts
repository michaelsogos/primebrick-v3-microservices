import {
  Column,
  Entity,
  Key,
  Unique,
  UniqueIndex,
  type UUID,
  EntityBase,
  Auditable,
  Deletable,
} from "@primebrick/dal-pg";

/**
 * `notification_rules` — the rules domain of the notification system
 * (arch-notification-system S2). HERALD RULES are the settings that ARM
 * job-handler triggers: the row lifecycle IS the enablement lifecycle
 * (create/restore arm, delete disarms — same cascade), so by the ratified
 * doctrine ("enable fields are a design error") no enabled column exists.
 *
 * The shape is deliberately transport-agnostic about the payload mapping:
 * `recipients`/`variables_map`/`filter` carry payload_map-dsl fragments
 * that the arming cascade compiles into the armed trigger's contract —
 * the rule is the setting, the trigger is the operative artifact.
 */
@Entity("notification_rules")
@UniqueIndex({ name: "notification_rules_system_key_uq" })
export class NotificationRuleEntity
  extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid: UUID;

  /** Optional human label — the list display falls back to event_subject. */
  @Column({ nullable: true })
  name?: string;

  /** The census-declared event this rule binds — never a closed vocabulary:
   *  the census grows and the authoring surface reads it live. */
  @Column({ nullable: false })
  event_subject: string;

  /** Narrowing predicate tree — copied verbatim into the armed trigger's
   *  code-owned `filter` field (same closed grammar). */
  @Column({ pgType: "jsonb", nullable: true })
  filter?: unknown;

  /** v1 'email' — the taxonomy stays OPEN for push/in-app channels. */
  @Column({ length: 30, nullable: false })
  channel: string;

  /** Explicit reference into this service's own template catalog —
   *  template and language are ORTHOGONAL rule properties. */
  @Column({ length: 100, nullable: false })
  template_code: string;

  /** 'fixed' (use `language`) | 'actor' (locale of the user whose action
   *  fired the event — compiles to the payload_map actor_locale meta). */
  @Column({ length: 20, nullable: false })
  language_mode: string;

  /** The fixed language when language_mode is 'fixed' — default en when
   *  unset, never an implicit current-user default. */
  @Column({ length: 10, nullable: true })
  language?: string;

  /** 1..N payload_map item entries — const static addresses or paths into
   *  the event payload. Resolving recipients IS the rule's job. */
  @Column({ pgType: "jsonb", nullable: false })
  recipients: unknown;

  /** payload_map entries object — template variable names mapped onto the
   *  event payload. */
  @Column({ pgType: "jsonb", nullable: true })
  variables_map?: unknown;

  /** Reconcile anchor for code-declared product-default rules (the job
   *  triggers vocabulary, same semantics) — NULL on user-authored rows,
   *  written ONLY by the boot reconcile, never editable via the governed
   *  surface. Soft-deleted rows keep it: the tombstone IS the
   *  never-resurrect enforcement. */
  @Unique("notification_rules_system_key_uq", 0)
  @Column({ length: 150, nullable: true })
  system_key?: string;
}
