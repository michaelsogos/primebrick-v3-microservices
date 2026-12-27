/**
 * Security-detection batch job — the auth_events sweep detectors
 * (arch-security-detection-alerting-breach-response, task 15):
 *
 *   CREDENTIAL_SPRAYING      — one source ip fails against N DISTINCT
 *                              usernames inside the window (the attacker
 *                              spreads guesses across accounts to dodge
 *                              the per-username rate-limit budget).
 *   BRUTEFORCE_DISTRIBUTED   — one username is failed against from N
 *                              DISTINCT source ips inside the window (the
 *                              attacker spreads sources to dodge the
 *                              per-ip budget).
 *
 * Shape: the platform SYSTEM-JOB pattern (partition-maintenance precedent,
 * censored verbatim): a durable callable mounted in this process, a
 * `lancelot.security_detection` trigger row materialized onto
 * chancellor.job_triggers via `declareSystemJobs` — the user owns
 * schedule/name afterwards, the code owns the interchange contract.
 * The executor is lancelot itself because auth_events lives in the
 * public schema — bedivere is the anomaly STORE, never a cross-schema
 * reader (R-D10).
 *
 * Strictly-observe doctrine (same as mass-export): detection NEVER
 * touches the auth flow — no lockout, no ban, no interference. The
 * response is the anomaly row + the herald alarm (free via entity
 * event); the reaction is human. A detector bug can never break
 * anything but the sweep itself: the handler boundary isolates the
 * failure to the job log.
 *
 * Config doctrine: rows in system.config_entries, read FRESH from the DB
 * at every sweep (census row 14 — the `config.changed` wipe debt makes
 * the in-memory holder unreliable exactly when it matters). Missing or
 * invalid rows disable the affected detector for that sweep — visible
 * in the job log, never silent.
 *
 * Signal-cap reality (measured, ledgered in the plan): the per-username
 * rate-limit budget (5/300s) caps observable failures per account at 5
 * per 300s — the distributed-bruteforce default threshold 5 is exactly
 * the observable maximum: the detector fires when an attack saturates
 * the platform's own mechanical protection, which IS the meaningful
 * signal.
 */

import {
  logger,
  makeNatsRoutes,
  serviceLaneVerify,
  declareSystemJobs,
  setProcessInterval,
  currentServiceCode,
  ValidationError,
  NatsClient,
  ANOMALY_REPORT_SUBJECT,
} from "@primebrick/sdk";
import { getAuthEventsService } from "./services/auth-events.service.js";
import { readSecurityDetectionRowsFresh } from "./security-detection-config.js";

const JOB_NAME = "security_detection";
/** Seed cadence — every 5 minutes. The row is user-editable afterwards. */
const SEED_SCHEDULE = "@every 5m";
const ARM_RETRY_MS = 30_000;
/** Event uuid references carried per finding — queryable drill-down for
 *  the operator, never user-data copies (ratified evidence doctrine). */
const SAMPLE_SIZE = 5;

const PAYLOAD_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: true,
};
const parsePayload = (raw: unknown): unknown => {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === "object" && !Array.isArray(raw)) return raw;
  throw new ValidationError(`${JOB_NAME}: payload must be an object or null`);
};

/** Positive finite number or undefined — config-row guard. */
function positiveInt(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : undefined;
}

export interface Finding {
  anomaly_type: "CREDENTIAL_SPRAYING" | "BRUTEFORCE_DISTRIBUTED";
  /** Attacker ip for spraying; null for distributed bruteforce. */
  ip: string | null;
  /** Targeted username for bruteforce; null for spraying. */
  subject: string | null;
  distinct_count: number;
  threshold: number;
  window_minutes: number;
  sample_event_uuids: string[];
}

/** The failure-signal row shape the detector consumes — the projection
 *  `listFailureSignalsInWindow` returns. */
export interface FailureSignal {
  uuid: string;
  ip_address: string | null;
  attempted_username: string | null;
  event_at: Date;
}

export interface DetectorTuning {
  sprayThreshold?: number;
  sprayWindowMin?: number;
  bruteThreshold?: number;
  bruteWindowMin?: number;
}

/**
 * Pure aggregation — the detector brain with zero I/O. Exported for the
 * unit tests: grouping, window filtering, threshold boundaries, null
 * handling, sample capping are all verified here without a database.
 * Events outside each detector's own window are dropped per-detector
 * (the query covers the widest window; each detector narrows).
 */
export function aggregateFindings(
  events: FailureSignal[],
  tuning: DetectorTuning,
  now: Date,
): Finding[] {
  const { sprayThreshold, sprayWindowMin, bruteThreshold, bruteWindowMin } = tuning;
  const findings: Finding[] = [];

  // ── CREDENTIAL_SPRAYING — 1 ip → N distinct usernames ──────────────────
  if (sprayThreshold !== undefined && sprayWindowMin !== undefined) {
    const sprayStart = new Date(now.getTime() - sprayWindowMin * 60_000);
    const byIp = new Map<string, { usernames: Set<string>; uuids: string[] }>();
    for (const ev of events) {
      if (!ev.ip_address || !ev.attempted_username) continue;
      if (ev.event_at < sprayStart) continue;
      const bucket = byIp.get(ev.ip_address) ?? { usernames: new Set(), uuids: [] };
      bucket.usernames.add(ev.attempted_username);
      if (bucket.uuids.length < SAMPLE_SIZE) bucket.uuids.push(ev.uuid);
      byIp.set(ev.ip_address, bucket);
    }
    for (const [ip, bucket] of byIp) {
      if (bucket.usernames.size >= sprayThreshold) {
        findings.push({
          anomaly_type: "CREDENTIAL_SPRAYING",
          ip,
          subject: null,
          distinct_count: bucket.usernames.size,
          threshold: sprayThreshold,
          window_minutes: sprayWindowMin,
          sample_event_uuids: bucket.uuids,
        });
      }
    }
  }

  // ── BRUTEFORCE_DISTRIBUTED — 1 username → N distinct ips ───────────────
  if (bruteThreshold !== undefined && bruteWindowMin !== undefined) {
    const bruteStart = new Date(now.getTime() - bruteWindowMin * 60_000);
    const byUsername = new Map<string, { ips: Set<string>; uuids: string[] }>();
    for (const ev of events) {
      if (!ev.ip_address || !ev.attempted_username) continue;
      if (ev.event_at < bruteStart) continue;
      const bucket = byUsername.get(ev.attempted_username) ?? { ips: new Set(), uuids: [] };
      bucket.ips.add(ev.ip_address);
      if (bucket.uuids.length < SAMPLE_SIZE) bucket.uuids.push(ev.uuid);
      byUsername.set(ev.attempted_username, bucket);
    }
    for (const [username, bucket] of byUsername) {
      if (bucket.ips.size >= bruteThreshold) {
        findings.push({
          anomaly_type: "BRUTEFORCE_DISTRIBUTED",
          ip: null,
          subject: username,
          distinct_count: bucket.ips.size,
          threshold: bruteThreshold,
          window_minutes: bruteWindowMin,
          sample_event_uuids: bucket.uuids,
        });
      }
    }
  }

  return findings;
}

/**
 * One detection sweep. Reads config fresh (never the in-memory holder —
 * census row 14), projects the window's failure signals once, aggregates
 * in code (the ratified design: the DSL cannot express COUNT(DISTINCT …)
 * and the in-window volume is mechanically bounded). Returns the
 * findings; publishing is the caller's concern.
 */
export async function runSecurityDetectionSweep(now: Date = new Date()): Promise<Finding[]> {
  const config = await readSecurityDetectionRowsFresh();
  const sprayThreshold = positiveInt(config.security_spraying_distinct_users_threshold);
  const sprayWindowMin = positiveInt(config.security_spraying_window_minutes);
  const bruteThreshold = positiveInt(config.security_bruteforce_distinct_ips_threshold);
  const bruteWindowMin = positiveInt(config.security_bruteforce_window_minutes);

  const sprayEnabled = sprayThreshold !== undefined && sprayWindowMin !== undefined;
  const bruteEnabled = bruteThreshold !== undefined && bruteWindowMin !== undefined;
  if (!sprayEnabled && !bruteEnabled) {
    logger.warn("security detection config rows missing — sweep inactive (both detectors off)", {
      security_event: "security_detection_config_unavailable",
    });
    return [];
  }

  const widestWindowMin = Math.max(
    sprayEnabled ? sprayWindowMin : 0,
    bruteEnabled ? bruteWindowMin : 0,
  );
  const windowStart = new Date(now.getTime() - widestWindowMin * 60_000);
  const events = await getAuthEventsService().listFailureSignalsInWindow(windowStart);

  return aggregateFindings(events, {
    sprayThreshold: sprayEnabled ? sprayThreshold : undefined,
    sprayWindowMin: sprayEnabled ? sprayWindowMin : undefined,
    bruteThreshold: bruteEnabled ? bruteThreshold : undefined,
    bruteWindowMin: bruteEnabled ? bruteWindowMin : undefined,
  }, now);
}

/** Fire-and-forget publish of one finding — same publisher doctrine as
 *  mass-export: never throws, failure lands in a structured security
 *  event. Severity HIGH: these are active attacks in progress, unlike
 *  mass-export's suspicious-but-possibly-legitimate MEDIUM. */
function publishFinding(finding: Finding, detectedAt: Date): void {
  const report = {
    anomaly_type: finding.anomaly_type,
    severity: "HIGH",
    evidence: {
      distinct_count: finding.distinct_count,
      threshold: finding.threshold,
      window_minutes: finding.window_minutes,
      window_start: new Date(detectedAt.getTime() - finding.window_minutes * 60_000).toISOString(),
      window_end: detectedAt.toISOString(),
      sample_event_uuids: finding.sample_event_uuids,
    },
    actor: null,
    ip: finding.ip,
    subject: finding.subject,
    service_code: currentServiceCode(),
    detected_at: detectedAt.toISOString(),
  };
  void NatsClient.publish(ANOMALY_REPORT_SUBJECT, report).catch((err) => {
    logger.warn("security-detection anomaly report publish failed — alarm lost, sweep unaffected", {
      security_event: "security_detection_report_publish_failed",
      error: err instanceof Error ? err.message : String(err),
    });
  });
}

/**
 * Mount the `<svc>.security_detection` callable and materialize the
 * system trigger — verbatim partition-maintenance shape. Called from the
 * boot once NATS is connected and migrations have succeeded.
 */
export async function mountSecurityDetectionJob(): Promise<void> {
  const svc = currentServiceCode();
  const subject = `${svc}.${JOB_NAME}`;

  await makeNatsRoutes(
    [
      {
        subject,
        durable: true,
        permissions: [],
        verify: serviceLaneVerify,
        payload_schema: { schema: PAYLOAD_JSON_SCHEMA, parse: parsePayload },
        label_key: `app.callable.${JOB_NAME}.label`,
        description_key: `app.callable.${JOB_NAME}.desc`,
        handler: async () => {
          logger.info(`${JOB_NAME} fired`, { tags: ["jobs"] });
          const detectedAt = new Date();
          const findings = await runSecurityDetectionSweep(detectedAt);
          for (const finding of findings) publishFinding(finding, detectedAt);
          logger.done(`${JOB_NAME} done — ${findings.length} finding(s)`, { tags: ["jobs"] });
          return {
            findings: findings.length,
            types: findings.map((f) => f.anomaly_type),
          };
        },
      },
    ],
    { serviceCode: svc },
  );
  logger.done(`${JOB_NAME} callable ready on ${subject}`, { tags: ["jobs"] });

  let armed = false;
  const tryDeclare = async (reason: string): Promise<void> => {
    if (armed) return;
    try {
      const results = await declareSystemJobs(
        [
          {
            key: JOB_NAME,
            name: `${svc}-security-detection`,
            schedule_spec: SEED_SCHEDULE,
            target_subject: subject,
            run_as: "system",
          },
        ],
        { timeoutMs: 3000 },
      );
      armed = true;
      logger.done(
        `${JOB_NAME} system trigger materialized (${results.map((r) => `${r.key}:${r.action}`).join(", ")})`,
        { tags: ["jobs"] },
      );
    } catch (err) {
      logger.warn(
        `${JOB_NAME} materialize failed (${reason}): ${err instanceof Error ? err.message : err} — retry pending`,
        { tags: ["jobs"] },
      );
    }
  };

  void tryDeclare("boot");
  setProcessInterval(`${svc}-security-detection-materialize-retry`, ARM_RETRY_MS, () => {
    void tryDeclare("interval");
  });
}
