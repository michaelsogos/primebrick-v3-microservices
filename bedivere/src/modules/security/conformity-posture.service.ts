/**
 * ConformityPostureService — the server-side aggregation of the conformity
 * posture (arch-conformity-center DESIGN TIC DEFINITIVO 2027-01-01 §7 —
 * evoluzione contract item 9: SQL aggregation governed, never raw row
 * extraction). Rooted at security_anomalies — the heaviest plane — the
 * service composes:
 *
 *   - severity totals as SQL GROUP BY counts (the mass data never crosses
 *     the wire row-by-row);
 *   - triage buckets computed against the SPARSE register — conformity
 *     events are human decisions, bounded by human work, so their rows are
 *     legitimately read whole and joined in-process;
 *   - 30-day trend buckets as date_trunc SQL aggregation;
 *   - open incidents as sparse rows with the countdown computed at serve
 *     time — hours_remaining, never the bare deadline as the only truth.
 *
 * Triage semantics (TIC-2 chiuso): an anomaly with NO register row is
 * untriaged — the red driver; preso_in_carico is the visible in-work
 * bucket; risolto/non_applicabile leave the counts entirely.
 */
import { DomainService, field, Filter, Project, GroupBy } from "@primebrick/dal-pg";
import { SecurityAnomalyEntity, ConformityEventEntity, SecurityIncidentEntity } from "../../domain/entities/registry.js";
import { entityActor } from "../../db/entity-repo.js";
import { securityAnomalyMeta } from "./security-anomaly.meta.js";
import { ConformityEventsService } from "./conformity-events.service.js";
import { SecurityIncidentsService } from "./security-incidents.service.js";

const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;

type SeverityBucket = Record<(typeof SEVERITIES)[number], number> & { total: number };

const emptyBucket = (): SeverityBucket => ({ CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, total: 0 });

export class ConformityPostureService extends DomainService<SecurityAnomalyEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: SecurityAnomalyEntity,
      actor: entityActor,
      list: {
        meta: securityAnomalyMeta,
        defaultSort: { key: "detected_at", dir: "desc" },
      },
    });
  }

  /** Per-severity totals over every live anomaly — SQL aggregation, the
   *  mass data never leaves the database row-by-row. */
  private async severityTotals(): Promise<SeverityBucket> {
    const rows = (await this.svc.query(
      [
        Project.field(field(SecurityAnomalyEntity, "severity" as never), "severity"),
        Project.expr("count(*)", "n"),
      ],
      {
        groupBy: [field(SecurityAnomalyEntity, "severity" as never)],
      },
    )) as { severity: string; n: string | number | bigint }[];
    const bucket = emptyBucket();
    for (const row of rows) {
      const sev = row.severity as keyof SeverityBucket;
      if (sev in bucket) {
        const n = Number(row.n);
        bucket[sev] = n;
        bucket.total += n;
      }
    }
    return bucket;
  }

  /** 30-day daily buckets — SQL date_trunc aggregation, zero-count days
   *  filled in-process so the sparkline never lies by omission. */
  private async anomalyTrend(): Promise<{ day: string; count: number }[]> {
    const rows = (await this.svc.query(
      [
        Project.expr("date_trunc('day', detected_at)", "bucket"),
        Project.expr("count(*)", "n"),
      ],
      {
        filters: [
          Filter.fieldValue(
            field(SecurityAnomalyEntity, "detected_at" as never),
            ">=",
            new Date(Date.now() - 30 * 86400_000),
          ),
        ],
        groupBy: [GroupBy.expr("date_trunc('day', detected_at)")],
      },
    )) as { bucket: string | Date; n: string | number | bigint }[];

    const byDay = new Map<string, number>();
    for (const row of rows) {
      const day = new Date(row.bucket).toISOString().slice(0, 10);
      byDay.set(day, (byDay.get(day) ?? 0) + Number(row.n));
    }
    const out: { day: string; count: number }[] = [];
    for (let i = 29; i >= 0; i--) {
      const day = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
      out.push({ day, count: byDay.get(day) ?? 0 });
    }
    return out;
  }

  /** The security section detail — the first living section of the
   *  conformity center (slice-A). */
  async securitySection() {
    const totals = await this.severityTotals();

    // The sparse register: every live anomaly-governing event row. Human
    // decisions are bounded by human work — reading them whole is the
    // correct economics, and the in-process join never scales with noise.
    const eventsService = new ConformityEventsService();
    const events = await eventsService.listAnomalyEvents().catch(() => [] as Record<string, unknown>[]);
    const eventBySubject = new Map<string, string>();
    for (const ev of events) {
      if (typeof ev.subject_uuid === "string" && typeof ev.state === "string") {
        eventBySubject.set(ev.subject_uuid, ev.state);
      }
    }

    // The triaged anomalies are bounded by the register's sparsity — full
    // rows are legitimate here because their count is human-decision-bound.
    let triagedSeverities: { uuid: string; severity: string }[] = [];
    const subjectUuids = [...eventBySubject.keys()];
    if (subjectUuids.length > 0) {
      triagedSeverities = (await this.svc.query(
        [
          Project.field(field(SecurityAnomalyEntity, "uuid" as never), "uuid"),
          Project.field(field(SecurityAnomalyEntity, "severity" as never), "severity"),
        ],
        {
          filters: [Filter.fieldValue(field(SecurityAnomalyEntity, "uuid" as never), "IN", subjectUuids)],
        },
      )) as { uuid: string; severity: string }[];
    }

    const untriaged = emptyBucket();
    const inCharge = emptyBucket();
    let closedTotal = 0;

    // Start from the totals, subtract what the register governs.
    for (const sev of SEVERITIES) {
      untriaged[sev] = totals[sev];
    }
    untriaged.total = totals.total;

    for (const row of triagedSeverities) {
      const state = eventBySubject.get(row.uuid);
      const sev = row.severity as keyof SeverityBucket;
      if (!(sev in untriaged) || !state) continue;
      untriaged[sev] -= 1;
      untriaged.total -= 1;
      if (state === "preso_in_carico") {
        inCharge[sev] += 1;
        inCharge.total += 1;
      } else {
        closedTotal += 1;
      }
    }

    // Open incidents — sparse by nature, the countdown computed at serve
    // time: hours_remaining, never the bare timestamp as the only truth.
    const incidentsService = new SecurityIncidentsService();
    const incidentRows = await incidentsService.listOpen().catch(() => [] as Record<string, unknown>[]);
    const now = Date.now();
    const openIncidents = incidentRows.map((row) => ({
      uuid: row.uuid,
      title: row.title,
      state: row.state,
      hours_remaining:
        row.authority_deadline != null
          ? Math.round(((new Date(row.authority_deadline as string).getTime() - now) / 3600_000) * 10) / 10
          : null,
    }));

    const trend = await this.anomalyTrend();

    // Worst-case reduction — the only honest semantics for security: one
    // critical/high untriaged anomaly or one open incident is enough for
    // red; medium/low untriaged alone is amber; clean is green.
    const state =
      untriaged.CRITICAL > 0 || untriaged.HIGH > 0 || openIncidents.length > 0
        ? "red"
        : untriaged.total > 0 || inCharge.total > 0
          ? "amber"
          : "green";

    return {
      state,
      anomalies: {
        untriaged,
        in_charge: inCharge,
        closed_total: closedTotal,
      },
      incidents: { count: openIncidents.length, open: openIncidents },
      trend,
    };
  }

  /** The master compact — every section's worst-case plus the critical
   *  strip. Slice-A: security is the living section; the others are the
   *  honest neutral placeholder the design mandates (never a fabricated
   *  green), landing slice by slice. */
  async master() {
    const security = await this.securitySection();

    const sections: Record<string, { state: string; headline: string | null; href: string }> = {
      security: {
        state: security.state,
        headline:
          security.anomalies.untriaged.total > 0
            ? `${security.anomalies.untriaged.total} anomalie non prese in carico`
            : security.incidents.count > 0
              ? `${security.incidents.count} incidenti aperti`
              : null,
        href: "/system/bedivere/conformity/security",
      },
    };
    for (const [key, slug] of [
      ["identity", "identity"],
      ["privacy", "privacy"],
      ["integrity", "integrity"],
      ["keys", "keys"],
      ["files", "files"],
      ["dr", "dr"],
      ["accessibility", "accessibility"],
      ["documents", "documents"],
    ] as const) {
      sections[key] = { state: "neutral", headline: null, href: `/system/bedivere/conformity/${slug}` };
    }

    // The critical strip — everything urgent anywhere, urgency-ordered.
    // Slice-A sources the security plane only; the strip grows with the
    // sections, never by fabrication.
    const strip: { kind: string; label: string; href: string; urgency_rank: number }[] = [];
    for (const incident of security.incidents.open) {
      strip.push({
        kind: "incident_deadline",
        label: `incidente "${incident.title}" — notifica autorità tra ${incident.hours_remaining}h`,
        href: "/system/bedivere/security_incidents",
        urgency_rank: 10,
      });
    }
    if (security.anomalies.untriaged.CRITICAL > 0) {
      strip.push({
        kind: "anomalies_critical",
        label: `${security.anomalies.untriaged.CRITICAL} anomalie critiche non prese in carico`,
        href: "/system/bedivere/conformity/security",
        urgency_rank: 20,
      });
    }
    if (security.anomalies.untriaged.HIGH > 0) {
      strip.push({
        kind: "anomalies_high",
        label: `${security.anomalies.untriaged.HIGH} anomalie ad alta severità non prese in carico`,
        href: "/system/bedivere/conformity/security",
        urgency_rank: 30,
      });
    }
    strip.sort((a, b) => a.urgency_rank - b.urgency_rank);

    return {
      generated_at: new Date().toISOString(),
      sections,
      strip,
    };
  }
}
