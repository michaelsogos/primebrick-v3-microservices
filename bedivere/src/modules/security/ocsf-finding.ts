/**
 * ocsf-finding — the taxonomy → OCSF Detection Finding mapping and emission
 * point of the security plane (arch-security-detection-alerting-breach-response
 * TASK 6, format ratified R-D9 2026-12-23: payload OCSF Detection Finding on
 * OTLP logs transport, standard-first emission — the boundary belongs to the
 * consumer, never to the emission).
 *
 * Schema source of truth: OCSF v1.3.0 detection_finding class
 * (github.com/ocsf/ocsf-schema v1.3.0 events/findings + includes + objects —
 * census receipts in the plan): required activity_id/category_uid/class_uid/
 * type_uid/severity_id/time/metadata/finding_info(uid+title). Severity scale
 * 2=Low/3=Medium/4=High/5=Critical — the internal closed vocabulary maps 1:1
 * without loss.
 *
 * MITRE attacks discipline: only VERIFIED mappings ride the finding —
 * MASS_EXPORT → T1213 Data from Information Repositories / TA0009 Collection
 * (the live sigma rule in the bench carries the identical mapping: emission
 * and detection rule must agree or the SIEM story fractures). Other types
 * ship without attacks this round — the field is optional, never invented.
 *
 * Emission doctrine: fire-and-forget like every detector — a SIEM outage or
 * an emission bug must never break the intake write, which is already durably
 * in the database when this runs.
 */

import { emitSecurityFinding, readServiceVersion, logger, extJsonStringify } from "@primebrick/sdk";
import type { SecurityFindingSeverity } from "@primebrick/sdk";

/** OCSF severity_id/caption per the v1.3.0 dictionary enum. */
const SEVERITY_MAP: Record<string, [number, string]> = {
  LOW: [2, "Low"],
  MEDIUM: [3, "Medium"],
  HIGH: [4, "High"],
  CRITICAL: [5, "Critical"],
};

/** The anomaly row shape consumed here — the intake's created entity. */
export interface AnomalyFindingInput {
  uuid: string;
  anomaly_type: string;
  severity: string;
  evidence: Record<string, unknown>;
  actor?: string | null;
  ip?: string | null;
  subject?: string | null;
  service_code?: string | null;
  detected_at: Date;
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "bigint") return Number(v);
  return undefined;
}

/** Human headline per anomaly type — technical English: these are machine
 *  artifacts for the SIEM plane, never UI copy (i18n exclusion by design:
 *  the consumer is a security operator reading a SIEM, not the end user). */
function titleFor(a: AnomalyFindingInput): string {
  const ev = a.evidence ?? {};
  switch (a.anomaly_type) {
    case "MASS_EXPORT": {
      const rows = asNumber(ev.rows_exported);
      const threshold = asNumber(ev.threshold);
      const base = `Mass export: ${a.subject ?? "unknown entity"}`;
      if (rows !== undefined) {
        return threshold !== undefined
          ? `${base} — ${rows} rows (threshold ${threshold})`
          : `${base} — ${rows} rows`;
      }
      return base;
    }
    case "CREDENTIAL_SPRAYING": {
      const count = asNumber(ev.distinct_count);
      const win = asNumber(ev.window_minutes);
      return count !== undefined && win !== undefined
        ? `Credential spraying: ${count} distinct accounts targeted in ${win}min`
        : "Credential spraying detected";
    }
    case "BRUTEFORCE_DISTRIBUTED": {
      const count = asNumber(ev.distinct_count);
      const win = asNumber(ev.window_minutes);
      const target = a.subject ? ` on ${a.subject}` : "";
      return count !== undefined && win !== undefined
        ? `Distributed brute force: ${count} distinct IPs${target} in ${win}min`
        : `Distributed brute force${target}`;
    }
    case "SCRAPING_CADENCE":
      return `Scraping cadence${a.subject ? `: ${a.subject}` : ""}`;
    case "RATE_LIMIT_DEGRADED":
      return "Rate limiting degraded — enforcement below expectations";
    case "DATA_BREACH":
      return "Data breach — confirmed verdict of the breach workflow";
    case "MFA_RESET_BY_ADMIN": {
      const admin = typeof ev.admin_actor === "string" ? ev.admin_actor : undefined;
      const passkeys = ev.include_passkeys === true ? " — passkeys removed" : "";
      return admin
        ? `MFA reset by admin ${admin}${passkeys}`
        : `MFA reset by admin${passkeys}`;
    }
    default:
      return `${a.anomaly_type} detected${a.subject ? `: ${a.subject}` : ""}`;
  }
}

/** MITRE attacks per type — VERIFIED mappings only (receipt: the live sigma
 *  rule primebrick-mass-export in the Wazuh bench carries technique T1213 /
 *  tactic TA0009 for exactly this class). unmapped types ship no attacks. */
function attacksFor(anomalyType: string): unknown[] | undefined {
  if (anomalyType === "MASS_EXPORT") {
    return [
      {
        tactic: { uid: "TA0009", name: "Collection" },
        technique: { uid: "T1213", name: "Data from Information Repositories" },
        version: "14",
      },
    ];
  }
  return undefined;
}

/**
 * Build the OCSF v1.3.0 Detection Finding for one anomaly row. `time` is the
 * detection instant (the fact time), never the row creation — the SIEM
 * analyst reads when the fact happened. `unmapped` carries the dimensional
 * non-PII evidence snapshot plus the dimensions without a schema home
 * (ip/service_code) — the exact semantic of the field.
 */
export function buildDetectionFinding(a: AnomalyFindingInput): Record<string, unknown> {
  const [severityId, severityCaption] = SEVERITY_MAP[a.severity] ?? [0, "Unknown"];
  const timeMs = a.detected_at.getTime();
  const attacks = attacksFor(a.anomaly_type);
  const title = titleFor(a);

  const findingInfo: Record<string, unknown> = {
    uid: a.uuid,
    title,
    types: [a.anomaly_type],
    desc: `Primebrick security anomaly ${a.anomaly_type} detected by ${a.service_code ?? "platform"}`,
    created_time: timeMs,
    first_seen_time: timeMs,
  };
  if (attacks) findingInfo.attacks = attacks;

  const finding: Record<string, unknown> = {
    activity_id: 1,
    activity_name: "Create",
    category_uid: 2,
    category_name: "Findings",
    class_uid: 2004,
    class_name: "Detection Finding",
    type_uid: 200401,
    type_name: "Detection Finding: Create",
    severity_id: severityId,
    severity: severityCaption,
    time: timeMs,
    status_id: 1,
    status: "New",
    message: title,
    metadata: {
      version: "1.3.0",
      product: {
        name: "Primebrick",
        vendor_name: "Primebrick",
        version: readServiceVersion(),
      },
    },
    finding_info: findingInfo,
    unmapped: {
      anomaly_type: a.anomaly_type,
      evidence: a.evidence ?? {},
      ip: a.ip ?? null,
      service_code: a.service_code ?? null,
    },
  };
  if (a.actor) {
    finding.actor = { user: { uid: a.actor } };
  }
  return finding;
}

/**
 * Emit the anomaly as an OCSF finding into the OTLP logs pipeline. NEVER
 * throws: every failure degrades to a structured warning — the intake write
 * is already durable when this runs, the emission is the downstream copy.
 */
export function emitAnomalyFinding(a: AnomalyFindingInput): void {
  try {
    const finding = buildDetectionFinding(a);
    // extJsonStringify — the canonical codec carries bigint natively: bare
    // JSON.stringify dies on the evidence counts (measured 2026-12-30: first
    // live emission lost to exactly this). Wire-plain output for plain values,
    // so the SIEM relay consumer (standard JSON) is unaffected.
    emitSecurityFinding(
      extJsonStringify(finding),
      (a.severity as SecurityFindingSeverity) ?? "MEDIUM",
    );
  } catch (err) {
    logger.warn("ocsf finding build/emit failed — anomaly safe in store, SIEM copy lost", {
      security_event: "ocsf_finding_emit_failed",
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
