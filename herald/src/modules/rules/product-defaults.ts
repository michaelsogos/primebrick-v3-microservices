/**
 * product-defaults — the out-of-box notification rules herald ships with
 * (arch-notification-system S3, ratifica Q5: product defaults via
 * materialize pattern — code declarations + boot reconcile — MAI patch
 * statiche).
 *
 * Semantics — creation-only, the rules-flavor of the materialize
 * sovereignty doctrine (job-handler system-triggers.ts:12-20):
 *   - NO row with the decl's system_key exists (deleted rows INCLUDED in
 *     the lookup) → create through the governed domain write-path, so the
 *     arming cascade fires exactly as it does for an admin-authored rule
 *   - a row exists in ANY state (live or soft-deleted) → SKIP entirely:
 *     never resurrect a user-deleted default, never overwrite admin tuning
 *     (every field of a rule is user-tunable — unlike system jobs, nothing
 *     is code-owned after creation)
 *
 * The soft-deleted tombstone is the never-resurrect enforcement — it
 * persists in the table and the lookup sees it.
 */
import { logger, runWithSession } from "@primebrick/sdk";
import { Filter, field } from "@primebrick/dal-pg";
import { actorSession } from "../../db/entity-repo.js";
import { ConfigEntryEntity } from "../../domain/entities/config_entry_entity.js";
import { dalInfra } from "../../db/dal.js";
import { NotificationRulesService } from "./rules.service.js";

export interface ProductDefaultRuleDecl {
  system_key: string;
  name: string;
  event_subject: string;
  channel: "email";
  template_code: string;
  language_mode: "fixed" | "actor" | "event";
  language?: string;
  /** Recipient entries in the persisted shape — plus the DECL-ONLY marker
   *  `{kind: "config_ref", key}` (D2 ratified 2026-12-18): the reconcile reads
   *  the herald config entry ONCE at materialize time and persists the value
   *  as a plain `{kind: "const", value}` literal. The rule is truth afterward
   *  — a valid external address is fine, the firing path never resolves
   *  anything, and admin tuning is never overwritten (creation-only). */
  recipients: unknown[];
  variables_map?: Record<string, unknown>;
  filter?: unknown;
}

/**
 * USER_LOCKED — the circle the notification system was born from
 * (feature-user-locked-event-transactional-email): the subject is emitted
 * by the be login flow with the locked user's snapshot, the optional raw
 * `notification.user_locale` fact, and the lockout facts. Recipients and
 * language resolve FROM THE EVENT — `language_mode: "event"` compiles the
 * `$.notification.user_locale` path whose absence falls through to the
 * herald org-default chain (ratified D-L2). `support_email` is deliberately
 * NOT mapped — herald's config supplies it at render time (ratified D-C1,
 * caller-wins merge).
 */
export const PRODUCT_DEFAULT_RULES: ProductDefaultRuleDecl[] = [
  {
    system_key: "herald.default.user_locked",
    name: "User locked — security notification",
    event_subject: "events.api.user_profile.on.locked",
    channel: "email",
    template_code: "user_locked",
    language_mode: "event",
    recipients: [{ kind: "path", path: "$.entity.email" }],
    variables_map: {
      display_name: { kind: "path", path: "$.entity.display_name" },
      locked_minutes: { kind: "path", path: "$.lockout.locked_minutes" },
    },
  },
  // QUARANTINE — the first real security notifications of the storage lane
  // (S4 wiring, D1/D2/D3 ratified 2026-12-18). The event is the AUTOMATIC
  // entity event on the quarantine-case create: the row denormalizes the
  // notification snapshot (object_key/namespace_code/sha256/size_bytes —
  // the pre-existing engine/signature/reason snapshot pattern extended),
  // so the payload IS mail-ready and emission can never be forgotten by
  // any future writer. Two separate rules (D3) discriminate on case_type
  // through the closed trigger-filter grammar — bare dot paths against the
  // decrypted envelope, per the chancellor matchFilter contract. Language
  // is fixed: recipients are static security-team addresses with no locale
  // fact anywhere in the platform — admin retunes per installation.
  {
    system_key: "herald.default.storage_quarantine_infected",
    name: "Storage quarantine — infected file",
    event_subject: "events.avalon.quarantine_case.>",
    channel: "email",
    template_code: "storage_file_quarantined",
    language_mode: "fixed",
    language: "en-US",
    recipients: [{ kind: "config_ref", key: "sec_it_email" }],
    filter: [
      { field: "event.action", op: "eq", value: "create" },
      { field: "entity_diff.after.case_type", op: "eq", value: "infected" },
    ],
    variables_map: {
      object_key: { kind: "path", path: "$.entity_diff.after.object_key" },
      namespace_code: { kind: "path", path: "$.entity_diff.after.namespace_code" },
      sha256: { kind: "path", path: "$.entity_diff.after.sha256" },
      size_bytes: { kind: "path", path: "$.entity_diff.after.size_bytes" },
      reason: { kind: "path", path: "$.entity_diff.after.reason" },
      engine: { kind: "path", path: "$.entity_diff.after.engine" },
    },
  },
  {
    system_key: "herald.default.storage_quarantine_scan_error",
    name: "Storage quarantine — scan error",
    event_subject: "events.avalon.quarantine_case.>",
    channel: "email",
    template_code: "storage_scan_error",
    language_mode: "fixed",
    language: "en-US",
    recipients: [{ kind: "config_ref", key: "sec_it_email" }],
    filter: [
      { field: "event.action", op: "eq", value: "create" },
      { field: "entity_diff.after.case_type", op: "eq", value: "scan_error" },
    ],
    variables_map: {
      object_key: { kind: "path", path: "$.entity_diff.after.object_key" },
      namespace_code: { kind: "path", path: "$.entity_diff.after.namespace_code" },
      sha256: { kind: "path", path: "$.entity_diff.after.sha256" },
      size_bytes: { kind: "path", path: "$.entity_diff.after.size_bytes" },
      reason: { kind: "path", path: "$.entity_diff.after.reason" },
      engine: { kind: "path", path: "$.entity_diff.after.engine" },
    },
  },
  // RATE-LIMIT RECOMMENDATION — the surfacing of the continuous measurement
  // machinery (TASK 26, arch-security-detection-alerting-breach-response frame
  // canonico). The event is the AUTOMATIC entity event on the
  // rate_limit_recommendation create — the row is sparse by construction
  // (state-change or heartbeat only), so every create IS a signal worth
  // mailing; no volume risk exists. The row itself is mail-ready: verdict,
  // the human recommendation note and the canonical snapshot it evaluates.
  // Fixed language: recipients are the static security-team address — admin
  // retunes per installation, same as the quarantine defaults.
  {
    system_key: "herald.default.rate_limit_recommendation",
    name: "Rate-limit recommendation — measurement machinery advisory",
    event_subject: "events.bedivere.rate_limit_recommendation.>",
    channel: "email",
    template_code: "rate_limit_recommendation",
    language_mode: "fixed",
    language: "en-US",
    recipients: [{ kind: "config_ref", key: "sec_it_email" }],
    filter: [{ field: "event.action", op: "eq", value: "create" }],
    variables_map: {
      verdict: { kind: "path", path: "$.entity_diff.after.verdict" },
      recommendation_text: { kind: "path", path: "$.entity_diff.after.recommendation_text" },
      canonical_points: { kind: "path", path: "$.entity_diff.after.canonical_points" },
      canonical_duration_sec: { kind: "path", path: "$.entity_diff.after.canonical_duration_sec" },
      consumption_fact: { kind: "path", path: "$.entity_diff.after.evidence.threshold_margin_consumption" },
    },
  },
  // SECURITY ANOMALY — the closing ring of the conformity center wave C3
  // (arch-conformity-center.md, security lane): rileva → mostra → ALLERTA.
  // The event is the AUTOMATIC entity event on the security_anomaly create —
  // emission is construction-guaranteed (dal-pg repo write path), the census
  // auto-declares `events.bedivere.security_anomaly.>` for every serving
  // bedivere. The filter grammar is closed and has no `in` operator — two
  // rules discriminate the two alerting severities, per the quarantine
  // infected/scan_error precedent (D3). LOW/MEDIUM never mail by design:
  // operational noise stays in the console, the admin's attention is a
  // finite resource the machinery protects. The row is mail-ready: closed
  // anomaly_type/severity vocabulary, dimensional actors, evidence jsonb
  // carrying per-type queryable references — drilled into flat template
  // variables, absent keys render empty (handlebars). Fixed language:
  // recipients are the static security-team address — admin retunes per
  // installation, same as the quarantine defaults.
  {
    system_key: "herald.default.security_anomaly_high",
    name: "Security anomaly — high severity",
    event_subject: "events.bedivere.security_anomaly.>",
    channel: "email",
    template_code: "security_anomaly_raised",
    language_mode: "fixed",
    language: "en-US",
    recipients: [{ kind: "config_ref", key: "sec_it_email" }],
    filter: [
      { field: "event.action", op: "eq", value: "create" },
      { field: "entity_diff.after.severity", op: "eq", value: "HIGH" },
    ],
    variables_map: {
      anomaly_type: { kind: "path", path: "$.entity_diff.after.anomaly_type" },
      severity: { kind: "path", path: "$.entity_diff.after.severity" },
      service_code: { kind: "path", path: "$.entity_diff.after.service_code" },
      detected_at: { kind: "path", path: "$.entity_diff.after.detected_at" },
      actor: { kind: "path", path: "$.entity_diff.after.actor" },
      ip: { kind: "path", path: "$.entity_diff.after.ip" },
      subject: { kind: "path", path: "$.entity_diff.after.subject" },
      table_name: { kind: "path", path: "$.entity_diff.after.evidence.table" },
      error_code: { kind: "path", path: "$.entity_diff.after.evidence.error_code" },
      error_message: { kind: "path", path: "$.entity_diff.after.evidence.error_message" },
    },
  },
  {
    system_key: "herald.default.security_anomaly_critical",
    name: "Security anomaly — critical severity",
    event_subject: "events.bedivere.security_anomaly.>",
    channel: "email",
    template_code: "security_anomaly_raised",
    language_mode: "fixed",
    language: "en-US",
    recipients: [{ kind: "config_ref", key: "sec_it_email" }],
    filter: [
      { field: "event.action", op: "eq", value: "create" },
      { field: "entity_diff.after.severity", op: "eq", value: "CRITICAL" },
    ],
    variables_map: {
      anomaly_type: { kind: "path", path: "$.entity_diff.after.anomaly_type" },
      severity: { kind: "path", path: "$.entity_diff.after.severity" },
      service_code: { kind: "path", path: "$.entity_diff.after.service_code" },
      detected_at: { kind: "path", path: "$.entity_diff.after.detected_at" },
      actor: { kind: "path", path: "$.entity_diff.after.actor" },
      ip: { kind: "path", path: "$.entity_diff.after.ip" },
      subject: { kind: "path", path: "$.entity_diff.after.subject" },
      table_name: { kind: "path", path: "$.entity_diff.after.evidence.table" },
      error_code: { kind: "path", path: "$.entity_diff.after.evidence.error_code" },
      error_message: { kind: "path", path: "$.entity_diff.after.evidence.error_message" },
    },
  },
];

/** Boot reconcile — creation-only. Best-effort with loud logging: a failed
 *  reconcile must never block the service boot (the rules surface keeps
 *  working; the next boot retries). */
export async function reconcileProductDefaultRules(): Promise<void> {
  const service = new NotificationRulesService();
  for (const decl of PRODUCT_DEFAULT_RULES) {
    try {
      const row = await runWithSession(actorSession("system:herald"), () => service.findBySystemKey(decl.system_key));
      if (row) {
        logger.info(
          `product-default rule ${decl.system_key} already present${row.deleted_at ? " (soft-deleted — user disablement, never resurrected)" : ""} — reconcile skips`,
          { tags: ["herald-rules"] },
        );
        continue;
      }
      // config_ref resolution (D2) — decl-only markers become plain const
      // literals BEFORE the governed create: the persisted rule carries no
      // indirection, the firing path never resolves anything, and a missing
      // config row aborts THIS decl loudly (retried at next boot) rather
      // than materializing a rule that notifies nobody.
      const recipients: unknown[] = [];
      await runWithSession(actorSession("system:herald"), async () => {
        for (const entry of decl.recipients) {
          const marker = entry as { kind?: string; key?: string };
          if (marker?.kind === "config_ref" && typeof marker.key === "string") {
            // server-side filtered read — never a full-table scan for one
            // key (findall-exposure doctrine). Same infra gateway the
            // config-repository-adapter rides.
            const rows = await dalInfra().findAll<ConfigEntryEntity>(ConfigEntryEntity, null, {
              filters: [Filter.fieldValue(field(ConfigEntryEntity, "key"), "=", marker.key)],
            });
            const row = Array.isArray(rows) ? rows[0] : undefined;
            if (!row?.value) {
              throw new Error(`config_ref recipients resolution failed — herald config '${marker.key}' missing or empty; seed it and restart`);
            }
            recipients.push({ kind: "const", value: row.value });
          } else {
            recipients.push(entry);
          }
        }
      });
      await runWithSession(actorSession("system:herald"), async () => {
        await service.create({
          system_key: decl.system_key,
          name: decl.name,
          event_subject: decl.event_subject,
          channel: decl.channel,
          template_code: decl.template_code,
          language_mode: decl.language_mode,
          ...(decl.language ? { language: decl.language } : {}),
          recipients,
          ...(decl.variables_map ? { variables_map: decl.variables_map } : {}),
          ...(decl.filter ? { filter: decl.filter } : {}),
        });
      });
      logger.info(`product-default rule ${decl.system_key} materialized — trigger armed in cascade`, {
        tags: ["herald-rules"],
      });
    } catch (error) {
      logger.error(`product-default rule ${decl.system_key} reconcile failed — retried at next boot`, {
        tags: ["herald-rules"],
        error,
      });
    }
  }
}
