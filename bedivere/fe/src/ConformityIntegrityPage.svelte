<script lang="ts">
  /**
   * ConformityIntegrityPage — `/system/bedivere/conformity/integrity`: the
   * integrity-and-audit section of the conformity center (arch-conformity-center
   * SLICE-C WAVE C2, 2027-01-01) — the anti-disaster section: it surfaces what
   * the platform detects at the source about its own evidence chain.
   *
   * Binding semantics (same doctrine as the security section): controls are
   * the unit — green compressed with zero detail, KO expanded with evidence
   * and the action path; ages in elapsed hours/minutes, never bare timestamps
   * as the only truth.
   *
   * Data plane: conformity_posture { section: "integrity" } — pure consumption
   * of the event plane, server-side SQL aggregation, never client counting.
   *
   * Styling doctrine (measured 2027-01-01): scoped CSS only — host tailwind
   * utilities are tree-shaken to the shell's own usage; semantic host tokens
   * consumed as CSS vars; light-dark() for theme adaptation.
   */
  import { onMount } from 'svelte';
  import { extJsonParse, type ModulePageHost } from '@primebrick/ui';

  let { ctx }: { ctx: ModulePageHost } = $props();

  type EvidenceRow = {
    uuid: string;
    severity: string;
    service_code: string | null;
    detected_at: string;
    age_hours: number;
    table_schema: string | null;
    table: string | null;
    entity_class: string | null;
    action: string | null;
    error_code: string | null;
    error_message: string | null;
    suppressed_count: number;
  };
  type CoverageService = {
    service_code: string;
    emission_count: number;
    first_seen: string;
    last_seen: string;
  };
  type Section = {
    state: string;
    controls: {
      audit_write_failures: {
        state: string;
        untriaged: number;
        in_charge: number;
        evidence: EvidenceRow[];
      };
      audit_coverage: {
        state: string;
        demonstrated: boolean;
        services: CoverageService[];
      };
    };
  };

  let posture = $state<{ status: 'loading' } | { status: 'denied' } | { status: 'error' } | { status: 'ready'; data: Section }>({ status: 'loading' });

  /**
   * ext-json carries integer tokens as bigint (the wire is int64-typed) —
   * strict equality against number literals can NEVER hold for them. Every
   * count is normalized to number-domain at the parse boundary (the doctrine
   * measured in the slice-A browser proof).
   */
  const num = (v: unknown): number => (typeof v === 'bigint' ? Number(v) : (v as number));
  function normalize(data: Section): Section {
    const c = data.controls.audit_write_failures;
    c.untriaged = num(c.untriaged);
    c.in_charge = num(c.in_charge);
    for (const row of c.evidence) {
      row.age_hours = num(row.age_hours);
      row.suppressed_count = num(row.suppressed_count);
    }
    for (const svc of data.controls.audit_coverage.services) {
      svc.emission_count = num(svc.emission_count);
    }
    return data;
  }

  async function load(): Promise<void> {
    try {
      const res = await ctx.api('/api/v1/actions/conformity_posture', { method: 'POST', body: '{"section":"integrity"}' });
      if (res.status === 403) { posture = { status: 'denied' }; return; }
      if (!res.ok) { posture = { status: 'error' }; return; }
      const data = normalize(extJsonParse<Section>(await res.text()));
      posture = { status: 'ready', data };
    } catch {
      posture = { status: 'error' };
    }
  }

  onMount(load);

  /** The drill into the operational list — filtered on the failure type, so
   *  the operator lands on the rows that matter, never the whole noise. The
   *  URL filter format is the platform-standard one the entity lists already
   *  accept (use-url-filters-sync). */
  const DRILL_HREF =
    '/system/bedivere/security_anomalies?filters[0][field]=anomaly_type&filters[0][op]==&filters[0][value]=AUDIT_WRITE_FAILURE';

  function ageLabel(hours: number): string {
    if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min fa`;
    if (hours < 48) return `${Math.round(hours)}h fa`;
    return `${Math.round(hours / 24)}g fa`;
  }
</script>

<div class="ci-page">
  {#if posture.status === 'loading'}
    <p class="ci-note">Caricamento della sezione…</p>
  {:else if posture.status === 'denied'}
    <p class="ci-note">Non hai il permesso di leggere la postura di integrità.</p>
  {:else if posture.status === 'error'}
    <p class="ci-error">La sezione non è raggiungibile in questo momento — riprova tra poco.</p>
  {:else}
    {@const data = posture.data}
    {@const failures = data.controls.audit_write_failures}
    {@const coverage = data.controls.audit_coverage}

    <div class="ci-head">
      <h1 class="ci-title">
        Integrità e audit —
        <span class="ci-tone--{data.state}">
          {data.state === 'red' ? 'attenzione richiesta' : data.state === 'amber' ? 'da presidiare' : 'in ordine'}
        </span>
      </h1>
      <a href="/system/bedivere/conformity" class="ci-backlink">← tutte le sezioni</a>
    </div>

    <!-- ══ controllo: fallimenti scrittura audit ══ -->
    <section
      class="ci-control"
      class:ci-control--green={failures.untriaged === 0 && failures.in_charge === 0}
      class:ci-control--amber={failures.untriaged === 0 && failures.in_charge > 0}
      class:ci-control--red={failures.untriaged > 0}
    >
      {#if failures.untriaged === 0}
        <div class="ci-okrow">
          <span class="ci-dot ci-dot--green"></span>
          <span class="ci-text">
            Scrittura audit — nessun fallimento in attesa di decisione{#if failures.in_charge > 0}&nbsp;({failures.in_charge} in lavorazione){/if}
          </span>
        </div>
      {:else}
        <h2 class="ci-control-title">
          Fallimenti della scrittura audit — la catena delle evidenze si sta interrompendo
        </h2>
        <p class="ci-explainer">
          La piattaforma non riesce a registrare la storia delle modifiche sulle tabelle indicate.
          Le operazioni degli utenti continuano a funzionare, ma quelle ore restano senza evidenza —
          va ripristinata la scrittura e documentato il buco.
        </p>
        <ul class="ci-evidence-list">
          {#each failures.evidence as row}
            <li class="ci-evidence">
              <div class="ci-evidence-main">
                <span class="ci-evidence-table">
                  {row.table_schema ? `${row.table_schema}.` : ''}{row.table ?? 'tabella sconosciuta'}
                </span>
                <span class="ci-note">
                  {#if row.service_code}segnalato da {row.service_code} · {/if}{#if row.action}{row.action} · {/if}{ageLabel(row.age_hours)}
                  {#if row.suppressed_count > 0}&nbsp;· altri {row.suppressed_count} fallimenti ripetuti soppressi{/if}
                </span>
                {#if row.error_message}
                  <span class="ci-evidence-error">{row.error_code ? `[${row.error_code}] ` : ''}{row.error_message}</span>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
        <div class="ci-actions">
          <a href={DRILL_HREF} class="ci-link">apri le anomalie di integrità per il triage →</a>
          {#if failures.in_charge > 0}
            <span class="ci-note">{failures.in_charge} già in lavorazione</span>
          {/if}
        </div>
      {/if}
    </section>

    <!-- ══ controllo: copertura della rilevazione — informativo onesto, mai verde ══ -->
    <section class="ci-control ci-control--neutral">
      <h2 class="ci-control-title">Copertura della rilevazione — chi ha dimostrato di riportare</h2>
      {#if coverage.demonstrated}
        <p class="ci-explainer">
          Questi mattoni hanno riportato almeno un fallimento di scrittura audit: per loro la
          rilevazione è provata sul campo, non solo attesa.
        </p>
        <ul class="ci-coverage-list">
          {#each coverage.services as svc}
            <li class="ci-coverage-row">
              <span class="ci-coverage-code">{svc.service_code}</span>
              <span class="ci-note">
                {svc.emission_count} {svc.emission_count === 1 ? 'segnalazione' : 'segnalazioni'} — ultima {ageLabel(Math.max(0.01, (Date.now() - new Date(svc.last_seen).getTime()) / 3600_000))}
              </span>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="ci-explainer">
          Nessun mattone ha ancora riportato un fallimento. Senza una prova sul campo la copertura
          non si può dichiarare: questa misura si accende alla prima segnalazione reale.
        </p>
      {/if}
    </section>
  {/if}
</div>

<style>
  /* Scoped and self-contained — see the doctrine note in the script block. */
  .ci-page {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
    padding: 1.5rem;
  }

  .ci-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 1rem;
  }
  .ci-title { font-size: 1.125rem; font-weight: 600; margin: 0; }
  .ci-tone--red { color: light-dark(#dc2626, #f87171); }
  .ci-tone--amber { color: light-dark(#d97706, #fbbf24); }
  .ci-tone--green { color: light-dark(#059669, #34d399); }
  .ci-backlink {
    font-size: 0.75rem;
    color: hsl(var(--muted-foreground, 215 16% 47%));
    text-decoration: none;
  }
  .ci-backlink:hover { text-decoration: underline; }

  /* ── controls ── */
  .ci-control {
    border-radius: 0.5rem;
    border: 1px solid hsl(var(--border, 214 32% 91%));
    padding: 1rem;
  }
  .ci-control--green {
    border-color: rgba(16, 185, 129, 0.6);
    background: rgba(16, 185, 129, 0.05);
  }
  .ci-control--red {
    border-color: rgba(239, 68, 68, 0.7);
    background: rgba(239, 68, 68, 0.05);
  }
  .ci-control--amber {
    border-color: rgba(245, 158, 11, 0.7);
    background: rgba(245, 158, 11, 0.05);
  }
  .ci-control--neutral {
    background: hsl(var(--card, 0 0% 100%));
  }
  .ci-control-title { font-size: 0.875rem; font-weight: 500; margin: 0; }
  .ci-explainer {
    margin: 0.5rem 0 0;
    font-size: 0.8125rem;
    color: hsl(var(--muted-foreground, 215 16% 47%));
    max-width: 46rem;
  }
  .ci-okrow { display: flex; align-items: center; gap: 0.5rem; }
  .ci-text { font-size: 0.875rem; }

  .ci-dot {
    display: inline-block;
    height: 0.5rem;
    width: 0.5rem;
    border-radius: 9999px;
    flex-shrink: 0;
  }
  .ci-dot--green { background: #10b981; }

  /* ── evidence rows ── */
  .ci-evidence-list {
    margin: 0.75rem 0 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .ci-evidence {
    border-radius: 0.375rem;
    border: 1px solid rgba(239, 68, 68, 0.4);
    background: hsl(var(--card, 0 0% 100%));
    padding: 0.5rem 0.75rem;
  }
  .ci-evidence-main { display: flex; flex-direction: column; gap: 0.125rem; min-width: 0; }
  .ci-evidence-table {
    font-size: 0.875rem;
    font-weight: 600;
    font-family: ui-monospace, monospace;
  }
  .ci-evidence-error {
    font-size: 0.75rem;
    color: light-dark(#b91c1c, #fca5a5);
    font-family: ui-monospace, monospace;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ci-actions { margin-top: 0.75rem; display: flex; align-items: center; gap: 0.75rem; }
  .ci-link {
    font-size: 0.875rem;
    color: hsl(var(--primary, 200 98% 39%));
    text-decoration: none;
  }
  .ci-link:hover { text-decoration: underline; }

  /* ── coverage ── */
  .ci-coverage-list {
    margin: 0.75rem 0 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }
  .ci-coverage-row {
    display: flex;
    align-items: baseline;
    gap: 0.75rem;
    font-size: 0.875rem;
  }
  .ci-coverage-code {
    font-family: ui-monospace, monospace;
    font-weight: 600;
  }

  /* ── text roles ── */
  .ci-note { font-size: 0.75rem; color: hsl(var(--muted-foreground, 215 16% 47%)); }
  .ci-error { font-size: 0.875rem; color: hsl(var(--destructive, 0 84% 60%)); }
</style>
