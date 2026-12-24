/**
 * arming — the cascade that turns a notification rule row into the armed
 * job-handler trigger (arch-notification-system S2, ratified design):
 *
 *   HERALD RULES → JH TRIGGER → JH LISTENER → JH DISPATCHER → HERALD PROCESSOR
 *
 * The rule is the setting; the trigger is the operative artifact. Arming is
 * the materialize pass keyed `rule.<uuid>` (the SDK prefixes `herald.` —
 * the row lands as `herald.rule.<uuid>` inside herald's own namespace),
 * disarming is the retract verb on the same key, and the whole lifecycle
 * rides the governed `jobs.ctl.triggers.*` control plane — herald never
 * touches `job.job_triggers` directly.
 *
 * The payload_map compiled here is the ratified translation: recipients as
 * list items (const static addresses or paths into the event payload),
 * language as const (fixed), actor_locale meta (actor mode) or the
 * recipient-locale path (event mode — absent path resolves empty and the
 * herald render chain owns org-default fallback, the ratified D-L2 chain),
 * variables as
 * the map entries the rule carries — plus the platform-owned request id
 * injector and the rule correlation key.
 */
import {
  declareSystemJobs,
  retractSystemJobs,
  rearmSystemJobs,
  logger,
  type SystemJobDecl,
} from "@primebrick/sdk";

export const NOTIFY_TARGET = "herald.notify";

function armingKey(ruleUuid: string): string {
  return `rule.${ruleUuid}`;
}

/** Compile the rule row into the system-job declaration — pure translation,
 *  exported for the unit test seam. */
export function ruleToSystemJobDecl(rule: Record<string, unknown>): SystemJobDecl {
  const payload_map: Record<string, unknown> = {
    request_id: { kind: "inject", inject: "uuid" },
    channel: { kind: "const", value: rule.channel ?? "email" },
    template_code: { kind: "const", value: rule.template_code },
    language_iso:
      rule.language_mode === "actor"
        ? { kind: "meta", meta: "actor_locale" }
        : rule.language_mode === "event"
          ? { kind: "path", path: "$.notification.user_locale" }
          : { kind: "const", value: rule.language ?? "en" },
    to: { kind: "list", items: rule.recipients },
    rule_uuid: { kind: "const", value: rule.uuid },
  };
  if (rule.variables_map && typeof rule.variables_map === "object" && Object.keys(rule.variables_map as object).length > 0) {
    payload_map.variables = { kind: "map", entries: rule.variables_map };
  }
  return {
    key: armingKey(rule.uuid as string),
    name: (rule.name as string) ?? `notification rule ${rule.event_subject}`,
    event_subject: rule.event_subject as string,
    target_subject: NOTIFY_TARGET,
    run_as: "system",
    ...(rule.filter ? { filter: rule.filter } : {}),
    payload_map: payload_map as SystemJobDecl["payload_map"],
  };
}

/** Arm or re-arm the rule's trigger — insert on first enable, delta-update
 *  on rule edits (the reconcile owns the code-owned fields). Never
 *  resurrects a retracted row BY DESIGN — the restore cascade re-arms
 *  first, then this pass converges the contract. */
export async function armRule(rule: Record<string, unknown>): Promise<void> {
  const results = await declareSystemJobs([ruleToSystemJobDecl(rule)]);
  for (const r of results) {
    if (r.action === "skipped_deleted") {
      logger.warn(`rule ${rule.uuid}: trigger row retracted — reconcile skipped it; the restore cascade is the only re-arm path`, {
        tags: ["herald-rules"],
      });
    }
  }
}

/** Disarm — the same action cascade soft-deletes BOTH rows: the rule write
 *  path calls this right after the rule's own soft-delete. */
export async function disarmRule(ruleUuid: string): Promise<void> {
  await retractSystemJobs([armingKey(ruleUuid)]);
}

/** Reverse cascade — restore first (the explicit owner-driven inverse the
 *  never-resurrect guard prescribes), then converge the contract. */
export async function rearmRule(rule: Record<string, unknown>): Promise<void> {
  await rearmSystemJobs([armingKey(rule.uuid as string)]);
  await armRule(rule);
}
