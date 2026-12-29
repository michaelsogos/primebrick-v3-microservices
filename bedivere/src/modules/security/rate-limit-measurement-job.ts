/**
 * Rate-limit measurement system job — the continuous measurement machinery of
 * the security frame canonico (arch-security-detection-alerting-breach-response
 * :321-326 — "il deliverable e' la MACHINERY, mai la taratura... misura continua
 * nel tempo... e alla fine la RECOMMENDATION per l'utente").
 *
 * Shape: the platform SYSTEM-JOB pattern verbatim (partition-maintenance and
 * security-detection precedents): a durable callable mounted in this process,
 * a `bedivere.rate_limit_measurement` trigger row materialized onto
 * chancellor.job_triggers via `declareSystemJobs` — the user owns the schedule
 * afterwards, the code owns the interchange contract.
 *
 * The executor is bedivere because the measurement is machinery-generalist
 * security-domain data: redis is the shared ground truth of consumption
 * (works with bricks asleep, zero new emission machinery), the rows live in
 * the brick that owns the security evidence plane.
 *
 * Strictly-observe doctrine (same as every detector): measurement NEVER
 * touches traffic — it reads redis counters and writes its own rows. A job
 * bug can never break anything but the sweep itself: the handler boundary
 * isolates the failure to the job log.
 *
 * Config doctrine: canonical thresholds from the SHARED CONFIG plane
 * (getSharedConfig — the same plane the enforcing bricks consume, hot-reloaded
 * by construction); measurement tuning from bedivere module config_entries
 * read FRESH at every sweep. Missing/invalid tuning rows degrade to the
 * declared defaults — visible in the job log, never silent.
 *
 * Honest-measurement contract: the sweep samples live fixed-window counters —
 * max_count is a LOWER BOUND of true window-final consumption (windows
 * expiring between sweeps are invisible). At seed cadence 60s vs canonical
 * window 300s coverage is ~5 samples/window — bias small and conservative.
 */

import {
  logger,
  makeNatsRoutes,
  serviceLaneVerify,
  declareSystemJobs,
  currentServiceCode,
  ValidationError,
  getRedisClient,
  getSharedConfig,
  runWithSession,
} from "@primebrick/sdk";
import { RateLimitMeasurementsService, type MeasurementSeriesRow } from "./rate-limit-measurements.service.js";
import { RateLimitRecommendationsService } from "./rate-limit-recommendations.service.js";
import { RECOMMENDATION_VERDICTS } from "../../domain/entities/rate_limit_recommendation_entity.js";
import { ConfigEntriesService } from "../config-entries/config-entries.service.js";
import { actorSession } from "../shared/actor-session.js";

const JOB_NAME = "rate_limit_measurement";
/** Seed cadence — every minute: ~5 samples per canonical 300s window. The
 *  row is user-editable afterwards (chancellor owns the schedule). */
const SEED_SCHEDULE = "@every 1m";
const ARM_RETRY_MS = 30_000;
/** Scan prefix — the authed class bucket layout of the sdk rate limiter
 *  (`primebrick:security_rate_limit:class` keyPrefix + `<class>:<user_key>`
 *  identity — rate-limit.ts:388,503). v1 measures the authed class only:
 *  frame canonico mondi-separati — auth-public is separate territory. */
const SCAN_PATTERN = "primebrick:security_rate_limit:class:authed:*";
const KEY_PREFIX = "primebrick:security_rate_limit:class:authed:";
/** Drill-down refs cap per sweep — same ratified shape as SAMPLE_SIZE in
 *  the security-detection job: queryable references, bounded rows. */
const REFS_CAP = 5;

const PAYLOAD_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: true,
};
const parsePayload = (raw: unknown): unknown => {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === "object" && !Array.isArray(raw)) return raw;
  throw new ValidationError(`${JOB_NAME}: payload must be an object or null`);
};

/** ext-json wire truth (ratified boundary doctrine): integers crossing the
 *  fabric arrive as native bigint — the SharedConfig plane is such a
 *  boundary. Convert with Number() at the boundary, never compare raw. */
function asNumber(value: unknown): number | undefined {
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return undefined;
}

export interface MeasurementTuning {
  window_hours: number;
  margin_factor: number;
  heartbeat_hours: number;
  min_sweeps: number;
  borderline_factor: number;
}

const DEFAULT_TUNING: MeasurementTuning = {
  window_hours: 24,
  margin_factor: 0.5,
  heartbeat_hours: 168,
  min_sweeps: 10,
  borderline_factor: 1.5,
};

/** Tuning from bedivere module config_entries — fresh per sweep, defaults
 *  on missing/invalid rows (visible in the job log via the caller). */
async function readTuning(): Promise<{ tuning: MeasurementTuning; missing: string[] }> {
  const config = new ConfigEntriesService();
  const missing: string[] = [];
  const readNum = async (key: string, fallback: number): Promise<number> => {
    const raw = await config.configValue(key);
    const n = raw === null || raw === undefined ? NaN : Number(raw);
    if (!Number.isFinite(n) || n <= 0) {
      missing.push(key);
      return fallback;
    }
    return n;
  };
  return {
    tuning: {
      window_hours: await readNum("rate_limit_measurement_window_hours", DEFAULT_TUNING.window_hours),
      margin_factor: await readNum("rate_limit_measurement_margin_factor", DEFAULT_TUNING.margin_factor),
      heartbeat_hours: await readNum("rate_limit_recommendation_heartbeat_hours", DEFAULT_TUNING.heartbeat_hours),
      min_sweeps: await readNum("rate_limit_measurement_min_sweeps", DEFAULT_TUNING.min_sweeps),
      borderline_factor: await readNum("rate_limit_measurement_borderline_factor", DEFAULT_TUNING.borderline_factor),
    },
    missing,
  };
}

export interface SweepObservation {
  key: string;
  user_ref: string;
  count: number;
}

/** Pure redis scan — every live authed-class bucket with its consumption.
 *  Exported for unit tests: no aggregation logic here, just transport. */
export async function scanAuthedBuckets(): Promise<SweepObservation[]> {
  const redis = getRedisClient();
  if (!redis) {
    throw new Error(`${JOB_NAME}: redis client unavailable — sweep impossible (cache bootstrap degraded)`);
  }
  const observations: SweepObservation[] = [];
  for await (const batch of redis.scanIterator({ MATCH: SCAN_PATTERN, COUNT: 200 })) {
    const keys = Array.isArray(batch) ? batch : [batch];
    if (!keys.length) continue;
    const counts = await redis.mGet(keys);
    for (let i = 0; i < keys.length; i++) {
      const count = Number(counts[i]);
      if (!Number.isFinite(count) || count <= 0) continue;
      observations.push({
        key: keys[i],
        user_ref: keys[i].startsWith(KEY_PREFIX) ? keys[i].slice(KEY_PREFIX.length) : keys[i],
        count,
      });
    }
  }
  return observations;
}

export interface SweepAggregate {
  active_keys: number;
  max_count: number;
  over_threshold_keys: number;
  near_threshold_keys: number;
  over_threshold_refs: { ref: string; count: number }[];
  count_distribution: Record<string, number>;
}

/** Pure aggregation — the sweep brain with zero I/O. Buckets by canonical
 *  threshold fraction: le_25/le_50/le_80/le_100/over. Exported for unit tests. */
export function aggregateSweep(observations: SweepObservation[], canonicalPoints: number): SweepAggregate {
  const dist: Record<string, number> = { le_25pct: 0, le_50pct: 0, le_80pct: 0, le_100pct: 0, over: 0 };
  let max = 0, over = 0, near = 0;
  const refs: { ref: string; count: number }[] = [];
  const sorted = [...observations].sort((a, b) => b.count - a.count);
  for (const o of observations) {
    if (o.count > max) max = o.count;
    const frac = o.count / canonicalPoints;
    if (frac <= 0.25) dist.le_25pct++;
    else if (frac <= 0.5) dist.le_50pct++;
    else if (frac <= 0.8) dist.le_80pct++;
    else if (frac <= 1.0) dist.le_100pct++;
    else dist.over++;
    if (o.count > canonicalPoints) {
      over++;
    } else if (frac >= 0.8) {
      near++;
    }
  }
  for (const o of sorted) {
    if (o.count > canonicalPoints && refs.length < REFS_CAP) refs.push({ ref: o.user_ref, count: o.count });
  }
  return {
    active_keys: observations.length,
    max_count: max,
    over_threshold_keys: over,
    near_threshold_keys: near,
    over_threshold_refs: refs,
    count_distribution: dist,
  };
}

export interface VerdictComputation {
  verdict: (typeof RECOMMENDATION_VERDICTS)[number];
  evidence: Record<string, unknown>;
  recommendation_text: string;
}

/**
 * Pure verdict logic — evidence + suggestion, NEVER a decision (piano :2497:
 * "la ri-decisione e' surfaced all'utente — mai decisa dalla machinery").
 * Exported for unit tests.
 *
 * too_tight discrimination, declared crude-honest: over-threshold consumption
 * within [points+1, points*borderline] is human-plausible borderline — a burst
 * barely crossing the wall. Consumption way past the wall (>borderline×) is
 * bot-consistent sustained volume — reported in evidence, never driving the
 * verdict: bots hitting the wall is the wall WORKING, not a calibration signal.
 * The human reads the evidence and overrides — that is the design, not a gap.
 */
export function computeVerdict(
  series: MeasurementSeriesRow[],
  canonicalPoints: number,
  canonicalDurationSec: number,
  tuning: MeasurementTuning,
  now: Date,
  windowStart: Date,
): VerdictComputation {
  const evidence: Record<string, unknown> = {
    sweeps: series.length,
    min_sweeps_required: tuning.min_sweeps,
    window_hours: tuning.window_hours,
    margin_factor: tuning.margin_factor,
    borderline_factor: tuning.borderline_factor,
  };

  const maxObserved = series.reduce((m, r) => Math.max(m, r.max_count), 0);
  const overSweeps = series.filter((r) => r.over_threshold_keys > 0);
  // magnitudo per-chiave over-threshold dalla serie — refs shape {ref,count}
  const overMagnitudes: number[] = [];
  const overRefs = new Set<string>();
  for (const r of overSweeps) {
    const refs = Array.isArray(r.over_threshold_refs) ? r.over_threshold_refs : [];
    for (const entry of refs) {
      if (entry && typeof entry === "object" && "ref" in (entry as Record<string, unknown>)) {
        const e = entry as { ref: string; count?: number };
        overRefs.add(e.ref);
        if (typeof e.count === "number") overMagnitudes.push(e.count);
      }
    }
  }
  const borderlineCap = Math.floor(canonicalPoints * tuning.borderline_factor);
  const borderlineCrosses = overMagnitudes.filter((c) => c <= borderlineCap);
  const beyondCount = overMagnitudes.filter((c) => c > borderlineCap).length;

  evidence.max_count_observed = maxObserved;
  evidence.over_threshold_sweeps = overSweeps.length;
  evidence.over_threshold_distinct_refs = overRefs.size;
  evidence.over_threshold_borderline_crosses = borderlineCrosses.length;
  evidence.over_threshold_beyond_borderline = beyondCount;
  evidence.threshold_margin_consumption = `${maxObserved}/${canonicalPoints}`;

  const fmtDate = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ");

  // too_tight POSITIVE-CAPTURE first, before the density guard: the capture
  // is fact regardless of series age — over-threshold borderline consumption
  // WAS observed. Guarded only against the literally-first sweep (series ≥ 2):
  // a single point is never a verdict. The absence claims below stay behind
  // the full density guard — saying "nothing is wrong" requires observation
  // time, saying "this happened" does not.
  if (borderlineCrosses.length > 0 && series.length >= 2) {
    return {
      verdict: "too_tight",
      evidence,
      recommendation_text:
        `Le soglie authed (${canonicalPoints} richieste / ${canonicalDurationSec}s) potrebbero essere TROPPO STRETTE. ` +
        `Nella finestra ${fmtDate(windowStart)} → ${fmtDate(now)} la machinery ha osservato consumo oltre soglia in fascia borderline ` +
        `(entro il ${Math.round(tuning.borderline_factor * 100)}% della soglia): ${borderlineCrosses.length} osservazioni su ${overRefs.size} chiavi distinte — ` +
        `consumo che una raffica utente legittima puo' produrre. Se quel traffico e' utente reale, la soglia sfiora l'uso legittimo: ` +
        `valutare un innalzamento verso la banda che non sfiora il 3x (frame canonico). ` +
        `${beyondCount > 0 ? `Osservazioni sostenute oltre il margine (bot-consistenti, il muro sta lavorando): ${beyondCount} — non pesano sul verdetto.` : ""} ` +
        `Consumo massimo misurato: ${maxObserved}/${canonicalPoints}. L'evidenza e' nella riga — la decisione resta umana.`,
    };
  }

  // Density guard for the absence claims — validated/too_loose assert what
  // the traffic does NOT do; that requires the series to have actually
  // accumulated. Positive captures already escaped above.
  if (series.length < tuning.min_sweeps) {
    return {
      verdict: "insufficient_evidence",
      evidence: { ...evidence, reason: `sweeps ${series.length} < minimo ${tuning.min_sweeps} — la serie si sta ancora accumulando` },
      recommendation_text:
        `Misura continua avviata: la serie di consumo rate-limit si sta accumulando ` +
        `(${series.length} campionamenti nella finestra, minimo ${tuning.min_sweeps} per un verdetto). ` +
        `Nessuna valutazione sulle soglie ancora possibile — la machinery misura, il verdetto arriva con l'evidenza.`,
    };
  }

  // Zero-consumption honesty: a window with NO observed traffic is not
  // validation — nothing consumed, nothing can be validated. The series is
  // dense enough (min_sweeps passed) but carries no consumption evidence.
  if (maxObserved === 0) {
    return {
      verdict: "insufficient_evidence",
      evidence: { ...evidence, max_count_observed: 0, reason: "nessun consumo osservato nella finestra — traffico autenticato assente, nulla da validare" },
      recommendation_text:
        `Nessun consumo rate-limit osservato nella finestra ${fmtDate(windowStart)} → ${fmtDate(now)}: ` +
        `il traffico autenticato misurabile e' assente — le soglie (${canonicalPoints} richieste / ${canonicalDurationSec}s) non possono essere validate ne' invalidate. ` +
        `La machinery continua a misurare: il verdetto matura quando il traffico reale riappare.`,
    };
  }

  // too_loose: nothing even approaches the wall — the margin analysis
  if (maxObserved < canonicalPoints * tuning.margin_factor) {
    const suggestion = Math.max(100, Math.ceil((maxObserved * 2) / 50) * 50);
    return {
      verdict: "too_loose",
      evidence: { ...evidence, suggestion_points: suggestion },
      recommendation_text:
        `Le soglie authed (${canonicalPoints} richieste / ${canonicalDurationSec}s) appaiono TROPPO LASCHE per l'uso osservato. ` +
        `Nella finestra ${fmtDate(windowStart)} → ${fmtDate(now)} il consumo massimo reale misurato e' ${maxObserved} richieste per finestra — ` +
        `sotto il ${Math.round(tuning.margin_factor * 100)}% della soglia: nulla si avvicina al muro. ` +
        `Una soglia verso ${suggestion}/${canonicalDurationSec}s coprirebbe il doppio del picco misurato stringendo lo spazio dei bot. ` +
        `Suggerimento, mai decisione: l'evidenza e' nella riga, la scelta resta umana.`,
    };
  }

  return {
    verdict: "validated",
    evidence,
    recommendation_text:
      `Le soglie authed (${canonicalPoints} richieste / ${canonicalDurationSec}s) sono COERENTI con l'uso osservato. ` +
      `Nella finestra ${fmtDate(windowStart)} → ${fmtDate(now)} il consumo massimo reale e' ${maxObserved}/${canonicalPoints}: ` +
      `il traffico si avvicina al muro senza consumo borderline oltre soglia — la banda del trade-off sta lavorando. ` +
      `${beyondCount > 0 ? `Consumo sostenuto oltre margine (bot-consistente) osservato: ${beyondCount} osservazioni — il muro sta facendo il suo lavoro.` : ""} ` +
      `Nessuna azione suggerita.`,
  };
}

/** One measurement sweep: scan → row write → evaluation → recommendation on
 *  state change/heartbeat. Returns the outcome for the job log. */
export async function runMeasurementSweep(now: Date = new Date()): Promise<{
  observations: number;
  max_count: number;
  verdict: string;
  recommendation_written: boolean;
}> {
  // canonical from the SHARED CONFIG plane — the same truth the enforcing
  // bricks consume, hot-reloaded by construction. Missing rows = sweep
  // impossible: loud failure, never a measurement against invented config.
  const shared = getSharedConfig();
  const canonicalPoints = asNumber(shared?.security_rate_limit_authed_user_points);
  const canonicalDuration = asNumber(shared?.security_rate_limit_authed_user_duration_sec);
  if (!canonicalPoints || !canonicalDuration || canonicalPoints <= 0 || canonicalDuration <= 0) {
    throw new Error(`${JOB_NAME}: canonical authed rate-limit rows unavailable in shared config — sweep refused, never measure against invented config`);
  }

  const { tuning, missing } = await readTuning();
  if (missing.length) {
    logger.info(`${JOB_NAME}: tuning rows missing/invalid, defaults applied — ${missing.join(", ")}`, { tags: ["jobs"] });
  }

  const observations = await scanAuthedBuckets();
  const aggregate = aggregateSweep(observations, canonicalPoints);

  const written = await runWithSession(actorSession("system:bedivere"), async () => {
    const measurements = new RateLimitMeasurementsService();
    const row = await measurements.create({
      sweep_at: now,
      traffic_class: "authed",
      active_keys: aggregate.active_keys,
      max_count: aggregate.max_count,
      over_threshold_keys: aggregate.over_threshold_keys,
      near_threshold_keys: aggregate.near_threshold_keys,
      over_threshold_refs: aggregate.over_threshold_refs,
      count_distribution: aggregate.count_distribution,
      canonical_points: canonicalPoints,
      canonical_duration_sec: canonicalDuration,
    } as never);

    // ── evaluation — the trailing-window series verdict ────────────────
    const recommendations = new RateLimitRecommendationsService();
    const windowStart = new Date(now.getTime() - tuning.window_hours * 3_600_000);
    const series = await measurements.listSeriesInWindow(windowStart);

    const computation = computeVerdict(series, canonicalPoints, canonicalDuration, tuning, now, windowStart);

    // state comparison — latest row verdict + heartbeat arithmetic
    const latest = await recommendations.latestRow();

    const heartbeatMs = tuning.heartbeat_hours * 3_600_000;
    const stateChanged = !latest || latest.verdict !== computation.verdict;
    const heartbeatDue = !latest || now.getTime() - new Date(latest.created_at).getTime() >= heartbeatMs;

    let recommendation_written = false;
    if (stateChanged || heartbeatDue) {
      await recommendations.create({
        verdict: computation.verdict,
        period_start: windowStart,
        period_end: now,
        evidence: computation.evidence,
        recommendation_text: computation.recommendation_text,
        canonical_points: canonicalPoints,
        canonical_duration_sec: canonicalDuration,
        creation_reason: stateChanged ? "state_change" : "heartbeat",
      } as never);
      recommendation_written = true;
    }
    return { row, verdict: computation.verdict, recommendation_written };
  });

  return {
    observations: observations.length,
    max_count: aggregate.max_count,
    verdict: written.verdict,
    recommendation_written: written.recommendation_written,
  };
}

/**
 * Mount the `bedivere.rate_limit_measurement` callable and materialize the
 * system trigger — verbatim security-detection/partition-maintenance shape.
 * Called from the boot once NATS is connected and migrations have succeeded.
 */
export async function mountRateLimitMeasurementJob(): Promise<void> {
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
        label_key: `bedivere.callable.${JOB_NAME}.label`,
        description_key: `bedivere.callable.${JOB_NAME}.desc`,
        handler: async () => {
          logger.info(`${JOB_NAME} fired`, { tags: ["jobs"] });
          const outcome = await runMeasurementSweep(new Date());
          logger.done(
            `${JOB_NAME} done — ${outcome.observations} observation(s), max ${outcome.max_count}, verdict ${outcome.verdict}${outcome.recommendation_written ? " (recommendation written)" : ""}`,
            { tags: ["jobs"] },
          );
          return outcome;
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
      // The control route REJECTS on validation/namespace failure — the
      // exception is the failure path, never a filtered status. Reconcile
      // is idempotent: re-declaring is a pure read, a disabled row is
      // never resurrected (partition-maintenance precedent verbatim).
      const results = await declareSystemJobs(
        [
          {
            key: JOB_NAME,
            name: `${svc}-rate-limit-measurement`,
            schedule_spec: SEED_SCHEDULE,
            target_subject: subject,
            run_as: "system",
          },
        ],
        { timeoutMs: 3000 },
      );
      armed = true;
      logger.done(
        `${JOB_NAME} system trigger materialized (${results.map((r) => `${r.key}:${r.action}`).join(", ")}) — ${reason}`,
        { tags: ["jobs"] },
      );
    } catch (err) {
      logger.warn(
        `${JOB_NAME} materialize failed (${reason}): ${err instanceof Error ? err.message : err} — retry in ${ARM_RETRY_MS / 1000}s`,
        { tags: ["jobs"] },
      );
    }
  };

  await tryDeclare("boot");
  if (!armed) {
    const timer = setInterval(() => void tryDeclare("retry"), ARM_RETRY_MS);
    if (typeof timer.unref === "function") timer.unref();
  }
}
