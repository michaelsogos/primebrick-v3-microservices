/**
 * Entity metadata for security_anomaly — returned by
 * GET /api/v1/entities/security_anomaly/meta. Pure data, no logic.
 * entities_ns "bedivere": the module OWNS bedivere.entities.* label keys
 * (seeded in bedivere.translations by the module's own patches).
 */
import type { EntityMeta } from "@primebrick/sdk";
import { withColumnConstraints } from "@primebrick/dal-pg";
import { SecurityAnomalyEntity } from "../../domain/entities/registry.js";

const UPDATED_DESC = { key: "updated_at", dir: "desc" as const };

const F_security_anomaly = (c: string) => `bedivere.entities.security_anomaly.fields.${c}`;

export const securityAnomalyMeta: EntityMeta = withColumnConstraints({
  entity: "security_anomaly",
  translation_key: "security_anomaly",
  entities_ns: "bedivere",
  uid: "uuid",
  display_field: "anomaly_type",
  columns: [
    { key: "anomaly_type", label_key: F_security_anomaly("anomaly_type"), type: "text", order: 10 },
    { key: "severity", label_key: F_security_anomaly("severity"), type: "text", order: 20 },
    { key: "actor", label_key: F_security_anomaly("actor"), type: "text", order: 30 },
    { key: "ip", label_key: F_security_anomaly("ip"), type: "text", order: 40 },
    { key: "subject", label_key: F_security_anomaly("subject"), type: "text", order: 50 },
    { key: "service_code", label_key: F_security_anomaly("service_code"), type: "text", order: 60 },
    { key: "detected_at", label_key: F_security_anomaly("detected_at"), type: "datetime", order: 70 },
  ],
  navigation: { group_path: ["security"] },
  table: { default_view: "table", default_sort: UPDATED_DESC, default_page_size: 25, page_size_options: [10, 25, 50] },
}, SecurityAnomalyEntity);
