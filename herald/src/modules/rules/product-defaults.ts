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
import { actorSession } from "../../db/entity-repo.js";
import { NotificationRulesService } from "./rules.service.js";

export interface ProductDefaultRuleDecl {
  system_key: string;
  name: string;
  event_subject: string;
  channel: "email";
  template_code: string;
  language_mode: "fixed" | "actor" | "event";
  language?: string;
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
      await runWithSession(actorSession("system:herald"), async () => {
        await service.create({
          system_key: decl.system_key,
          name: decl.name,
          event_subject: decl.event_subject,
          channel: decl.channel,
          template_code: decl.template_code,
          language_mode: decl.language_mode,
          ...(decl.language ? { language: decl.language } : {}),
          recipients: decl.recipients,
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
