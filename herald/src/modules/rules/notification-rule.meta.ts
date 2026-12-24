/**
 * Entity metadata for `notification_rule` — the rules domain surface.
 * Same contract conventions as the module's other metas: label keys in the
 * `herald.entities.notification_rule.*` namespace, written by the service's
 * own translation patches.
 */
import type { EntityMeta } from "@primebrick/sdk";
import { withColumnConstraints } from "@primebrick/dal-pg";
import { NotificationRuleEntity } from "../../domain/entities/registry.js";
const UPDATED_DESC = { key: "updated_at", dir: "desc" as const };
const F = (c: string) => `herald.entities.notification_rule.fields.${c}`;
export const notificationRuleMeta: EntityMeta = withColumnConstraints({
  entity: "notification_rule",
  translation_key: "notification_rule",
  entities_ns: "herald",
  uid: "uuid",
  display_field: "event_subject",
  columns: [
    { key: "name", label_key: F("name"), type: "text", order: 5 },
    { key: "event_subject", label_key: F("event_subject"), type: "text", order: 10 },
    { key: "channel", label_key: F("channel"), type: "text", order: 20 },
    { key: "template_code", label_key: F("template_code"), type: "text", order: 30 },
    { key: "language_mode", label_key: F("language_mode"), type: "text", order: 40, default_visible: false },
    { key: "language", label_key: F("language"), type: "text", order: 50, default_visible: false },
    { key: "recipients", label_key: F("recipients"), type: "text", format: "json", order: 60, default_visible: false },
    { key: "variables_map", label_key: F("variables_map"), type: "text", format: "json", order: 70, default_visible: false },
    { key: "filter", label_key: F("filter"), type: "text", format: "json", order: 80, default_visible: false },
  ],
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, NotificationRuleEntity);
