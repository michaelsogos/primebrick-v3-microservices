/**
 * NotificationRuleEntity — storage.notification_rules: polymorphic
 * event × channel × target notification rules (P6-ratified redesign).
 * v1 channels: email + push to registered users + free email addresses.
 * The polymorphic per-channel target model is designed for future channels
 * (slack/teams/sms/whatsapp) without data migration.
 */
import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import { Column, Entity, Key, AuditTrail, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

@Entity("notification_rules", "storage")
@AuditTrail()
export class NotificationRuleEntity extends Deletable(Auditable(EntityBase)) implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ length: 40, nullable: false })
  event_type!: string;

  @Column({ length: 16, nullable: false })
  channel!: string;

  @Column({ length: 320, nullable: true })
  target_email?: string;

  @Column({ pgType: "uuid", nullable: true })
  target_user_uuid?: UUID;

  @Column({ pgType: "uuid", nullable: true })
  org_uuid?: UUID;

  @Column({ pgType: "uuid", nullable: true })
  namespace_uuid?: UUID;

  @Column({ length: 16, nullable: false, defaultSql: "'any'" })
  perimeter!: string;

  @Column({ pgType: "boolean", nullable: false, defaultSql: "true" })
  enabled!: boolean;

  @Column({ length: 255, nullable: true })
  label?: string;
}
