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
import { DomainService, field, Filter, Project, GroupBy, Sort } from "@primebrick/dal-pg";
import { SecurityAnomalyEntity, ConformityEventEntity, SecurityIncidentEntity } from "../../domain/entities/registry.js";
import { entityActor } from "../../db/entity-repo.js";
import { securityAnomalyMeta } from "./security-anomaly.meta.js";
import { ConformityEventsService } from "./conformity-events.service.js";
import { SecurityIncidentsService } from "./security-incidents.service.js";
import { typesRoutedOutOfSecurity, typesOfSection } from "./anomaly-section-map.js";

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
   *  mass data never leaves the database row-by-row. Optional type filters:
   *  `includeTypes` restricts to the section's own bucket, `excludeTypes`
   *  removes types governed by another LIVING section (the routing
   *  fallback — never-hide-red — keeps every other type visible here). */
  private async severityTotals(opts: { includeTypes?: string[]; excludeTypes?: string[] } = {}): Promise<SeverityBucket> {
    const filters = [];
    if (opts.includeTypes && opts.includeTypes.length > 0) {
      filters.push(Filter.fieldValue(field(SecurityAnomalyEntity, "anomaly_type" as never), "IN", opts.includeTypes));
    }
    if (opts.excludeTypes && opts.excludeTypes.length > 0) {
      filters.push(Filter.fieldValue(field(SecurityAnomalyEntity, "anomaly_type" as never), "NOT IN", opts.excludeTypes));
    }
    const rows = (await this.svc.query(
      [
        Project.field(field(SecurityAnomalyEntity, "severity" as never), "severity"),
        Project.expr("count(*)", "n"),
      ],
      {
        filters: filters.length > 0 ? filters : undefined,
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
   *  conformity center (slice-A). Routing (WAVE C2): types governed by
   *  another LIVING section are excluded — they have their own home; every
   *  other type stays visible here by the never-hide-red fallback. */
  async securitySection() {
    const routedOut = typesRoutedOutOfSecurity();
    const totals = await this.severityTotals({ excludeTypes: routedOut });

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
    // The same routing exclusion applies to the subtraction: a triaged
    // integrity-type anomaly must never subtract from a bucket that never
    // counted it (the counts would go negative-by-drift).
    let triagedSeverities: { uuid: string; severity: string }[] = [];
    const subjectUuids = [...eventBySubject.keys()];
    if (subjectUuids.length > 0) {
      const triagedFilters = [Filter.fieldValue(field(SecurityAnomalyEntity, "uuid" as never), "IN", subjectUuids)];
      if (routedOut.length > 0) {
        triagedFilters.push(Filter.fieldValue(field(SecurityAnomalyEntity, "anomaly_type" as never), "NOT IN", routedOut));
      }
      triagedSeverities = (await this.svc.query(
        [
          Project.field(field(SecurityAnomalyEntity, "uuid" as never), "uuid"),
          Project.field(field(SecurityAnomalyEntity, "severity" as never), "severity"),
        ],
        {
          filters: triagedFilters,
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

  /** The integrity section detail (WAVE C2) — pure consumption of the event
   *  plane, zero scans: the audit-write failures the platform detected at
   *  the source, governed by the same sparse human register as security.
   *
   *  Controls:
   *   - audit_write_failures: red-expanded when untriaged failures exist —
   *     evidence rows carry table/service/PG-error/age, never row values;
   *   - audit_coverage: honest informational, never green/red — the services
   *     that have PROVEN emission (ever-seen, survives resolution: the proof
   *     of wiring is historical). Zero emissions is the undeclared perimeter,
   *     never a fabricated green. */
  async integritySection() {
    const types = typesOfSection("integrity");

    // The sparse register — same economics as security: human decisions are
    // bounded by human work, read whole and joined in-process.
    const eventsService = new ConformityEventsService();
    const events = await eventsService.listAnomalyEvents().catch(() => [] as Record<string, unknown>[]);
    const triagedUuids: string[] = [];
    const inChargeUuids: string[] = [];
    for (const ev of events) {
      if (typeof ev.subject_uuid !== "string") continue;
      triagedUuids.push(ev.subject_uuid);
      if (ev.state === "preso_in_carico") inChargeUuids.push(ev.subject_uuid);
    }

    const typeFilter = () => Filter.fieldValue(field(SecurityAnomalyEntity, "anomaly_type" as never), "IN", types);

    const countBucket = async (extraFilters: ReturnType<typeof typeFilter>[]): Promise<SeverityBucket> => {
      const rows = (await this.svc.query(
        [
          Project.field(field(SecurityAnomalyEntity, "severity" as never), "severity"),
          Project.expr("count(*)", "n"),
        ],
        {
          filters: [typeFilter(), ...extraFilters],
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
    };

    // Untriaged — the direct anti-join: no register row governing the uuid.
    const untriagedFilters = [];
    if (triagedUuids.length > 0) {
      untriagedFilters.push(Filter.fieldValue(field(SecurityAnomalyEntity, "uuid" as never), "NOT IN", triagedUuids));
    }
    const untriaged = await countBucket(untriagedFilters);

    // In-charge — visible in-work bucket, out of the red driver.
    const inCharge = inChargeUuids.length > 0
      ? await countBucket([Filter.fieldValue(field(SecurityAnomalyEntity, "uuid" as never), "IN", inChargeUuids)])
      : emptyBucket();

    // Evidence rows — top-5 untriaged, shaped for the operator: what table,
    // which service, what PG error, how long ago. Never row values (the
    // detector sanitizes at the source — the section surfaces that shape).
    // The read is bounded by construction: FindOptions carries no LIMIT, so
    // the governed door is the cursor stream — five rows cross the process
    // boundary, then the cursor closes (the design letter: never whole rows
    // beyond the top-N of evidence).
    const evidenceRows: {
      uuid: string;
      severity: string;
      service_code?: string;
      detected_at: string | Date;
      evidence?: Record<string, unknown>;
    }[] = [];
    try {
      const stream = (await this.svc.query(
        [
          Project.field(field(SecurityAnomalyEntity, "uuid" as never), "uuid"),
          Project.field(field(SecurityAnomalyEntity, "severity" as never), "severity"),
          Project.field(field(SecurityAnomalyEntity, "service_code" as never), "service_code"),
          Project.field(field(SecurityAnomalyEntity, "detected_at" as never), "detected_at"),
          Project.field(field(SecurityAnomalyEntity, "evidence" as never), "evidence"),
        ],
        {
          filters: [typeFilter(), ...untriagedFilters],
          sorting: [Sort.by(field(SecurityAnomalyEntity, "detected_at" as never), "DESC")],
          stream: true,
        } as never,
      )) as unknown as AsyncIterable<(typeof evidenceRows)[number]>;
      for await (const row of stream) {
        evidenceRows.push(row);
        if (evidenceRows.length >= 5) break;
      }
    } catch {
      // Evidence is the drill-down surface — a read hiccup must never kill
      // the posture composition; the counts above remain the honest truth.
    }
    const now = Date.now();
    const evidence = evidenceRows.map((row) => ({
      uuid: row.uuid,
      severity: row.severity,
      service_code: row.service_code ?? null,
      detected_at: row.detected_at instanceof Date ? row.detected_at.toISOString() : String(row.detected_at),
      age_hours: Math.round(((now - new Date(row.detected_at).getTime()) / 3600_000) * 10) / 10,
      table_schema: typeof row.evidence?.schema === "string" ? row.evidence.schema : null,
      table: typeof row.evidence?.table === "string" ? row.evidence.table : null,
      entity_class: typeof row.evidence?.entity_class === "string" ? row.evidence.entity_class : null,
      action: typeof row.evidence?.action === "string" ? row.evidence.action : null,
      error_code: typeof row.evidence?.error_code === "string" ? row.evidence.error_code : null,
      error_message: typeof row.evidence?.error_message === "string" ? row.evidence.error_message : null,
      suppressed_count: typeof row.evidence?.suppressed_count === "number" ? row.evidence.suppressed_count : 0,
    }));

    // Coverage — ever-seen proof of emission per service, never triage-filtered:
    // a resolved failure still PROVES the brick reports. Zero rows is the
    // undeclared perimeter — honestly neutral, never green.
    const coverageRows = (await this.svc.query(
      [
        Project.field(field(SecurityAnomalyEntity, "service_code" as never), "service_code"),
        Project.expr("count(*)", "emission_count"),
        Project.expr("min(detected_at)", "first_seen"),
        Project.expr("max(detected_at)", "last_seen"),
      ],
      {
        filters: [typeFilter()],
        groupBy: [field(SecurityAnomalyEntity, "service_code" as never)],
      },
    ).catch(() => [])) as {
      service_code?: string;
      emission_count: string | number | bigint;
      first_seen: string | Date;
      last_seen: string | Date;
    }[];
    const services = coverageRows
      .filter((row) => typeof row.service_code === "string" && row.service_code.length > 0)
      .map((row) => ({
        service_code: row.service_code as string,
        emission_count: Number(row.emission_count),
        first_seen: row.first_seen instanceof Date ? row.first_seen.toISOString() : String(row.first_seen),
        last_seen: row.last_seen instanceof Date ? row.last_seen.toISOString() : String(row.last_seen),
      }));

    // The reduction — the design text verbatim: green when zero open
    // untriaged failures; amber when the work is in charge but unfinished.
    const state = untriaged.total > 0 ? "red" : inCharge.total > 0 ? "amber" : "green";

    return {
      state,
      controls: {
        audit_write_failures: {
          state,
          untriaged: untriaged.total,
          in_charge: inCharge.total,
          untriaged_by_severity: untriaged,
          evidence,
        },
        audit_coverage: {
          state: "neutral",
          demonstrated: services.length > 0,
          services,
        },
      },
    };
  }

  /** The master compact — every section's worst-case plus the critical
   *  strip. Slice-A: security is the living section; the others are the
   *  honest neutral placeholder the design mandates (never a fabricated
   *  green), landing slice by slice. */
  async master() {
    const security = await this.securitySection();
    const integrity = await this.integritySection();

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
      integrity: {
        state: integrity.state,
        headline:
          integrity.controls.audit_write_failures.untriaged > 0
            ? `${integrity.controls.audit_write_failures.untriaged} fallimenti scrittura audit non presi in carico`
            : integrity.controls.audit_write_failures.in_charge > 0
              ? `${integrity.controls.audit_write_failures.in_charge} fallimenti audit in lavorazione`
              : null,
        href: "/system/bedivere/conformity/integrity",
      },
    };
    for (const [key, slug] of [
      ["identity", "identity"],
      ["privacy", "privacy"],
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
    // The integrity plane in the strip — cross-domain urgency by design.
    // Rank 25: a broken evidence chain outranks ordinary high-severity
    // noise because it compromises the memory every other control trusts.
    if (integrity.controls.audit_write_failures.untriaged > 0) {
      strip.push({
        kind: "audit_write_failures",
        label: `${integrity.controls.audit_write_failures.untriaged} fallimenti della scrittura audit — la catena delle evidenze è rotta`,
        href: "/system/bedivere/conformity/integrity",
        urgency_rank: 25,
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
