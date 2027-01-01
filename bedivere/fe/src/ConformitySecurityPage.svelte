<script lang="ts">
  /**
   * ConformitySecurityPage — `/system/bedivere/conformity/security`: the
   * security section of the conformity center — slice-A's living section
   * (arch-conformity-center DESIGN TIC DEFINITIVO 2027-01-01).
   *
   * Binding semantics: controls are the unit — green compressed with zero
   * detail, KO expanded with evidence + the action path; countdowns in
   * missing hours, never bare timestamps; the work register actions
   * (prendi in carico / risolto) are the operator's gestures on the
   * untriaged evidence itself.
   *
   * Data plane: conformity_posture { section: "security" } — server-side
   * SQL aggregation, never client-side counting.
   *
   * Styling doctrine (measured 2027-01-01): scoped CSS only — host tailwind
   * utilities are tree-shaken to the shell's own usage and cannot be relied
   * upon from a remote chunk; semantic host tokens consumed as CSS vars.
   */
  import { onMount } from 'svelte';
  import { extJsonParse, SparklineBars, type ModulePageHost } from '@primebrick/ui';

  let { ctx }: { ctx: ModulePageHost } = $props();

  type SeverityBucket = { CRITICAL: number; HIGH: number; MEDIUM: number; LOW: number; total: number };
  type OpenIncident = { uuid: string; title: string; state: string; hours_remaining: number | null };
  type Section = {
    state: string;
    anomalies: { untriaged: SeverityBucket; in_charge: SeverityBucket; closed_total: number };
    incidents: { count: number; open: OpenIncident[] };
    trend: { day: string; count: number }[];
  };

  let posture = $state<{ status: 'loading' } | { status: 'denied' } | { status: 'error' } | { status: 'ready'; data: Section }>({ status: 'loading' });

  /**
   * ext-json carries integer tokens as bigint (the wire is int64-typed) —
   * strict equality against number literals (`count === 0`) can NEVER hold
   * for them. Every count is normalized to number-domain at the parse
   * boundary, the same doctrine the documents page applies (`asNumber`).
   */
  const num = (v: unknown): number => (typeof v === 'bigint' ? Number(v) : (v as number));
  function normalize(data: Section): Section {
    for (const bucket of [data.anomalies.untriaged, data.anomalies.in_charge]) {
      bucket.CRITICAL = num(bucket.CRITICAL);
      bucket.HIGH = num(bucket.HIGH);
      bucket.MEDIUM = num(bucket.MEDIUM);
      bucket.LOW = num(bucket.LOW);
      bucket.total = num(bucket.total);
    }
    data.anomalies.closed_total = num(data.anomalies.closed_total);
    data.incidents.count = num(data.incidents.count);
    for (const inc of data.incidents.open) {
      if (inc.hours_remaining !== null) inc.hours_remaining = num(inc.hours_remaining);
    }
    for (const t of data.trend) t.count = num(t.count);
    return data;
  }

  async function load(): Promise<void> {
    try {
      const res = await ctx.api('/api/v1/actions/conformity_posture', { method: 'POST', body: '{"section":"security"}' });
      if (res.status === 403) { posture = { status: 'denied' }; return; }
      if (!res.ok) { posture = { status: 'error' }; return; }
      const data = normalize(extJsonParse<Section>(await res.text()));
      posture = { status: 'ready', data };
    } catch {
      posture = { status: 'error' };
    }
  }

  onMount(load);

  const trendBuckets = (trend: { day: string; count: number }[]) =>
    trend.map((t) => ({ bucket_start: t.day, count: t.count }));
</script>

<div class="cs-page">
  {#if posture.status === 'loading'}
    <p class="cs-note">Caricamento della sezione…</p>
  {:else if posture.status === 'denied'}
    <p class="cs-note">Non hai il permesso di leggere la postura di sicurezza.</p>
  {:else if posture.status === 'error'}
    <p class="cs-error">La sezione non è raggiungibile in questo momento — riprova tra poco.</p>
  {:else}
    {@const data = posture.data}

    <div class="cs-head">
      <h1 class="cs-title">
        Sicurezza —
        <span class="cs-tone--{data.state}">
          {data.state === 'red' ? 'attenzione richiesta' : data.state === 'amber' ? 'da presidiare' : 'in ordine'}
        </span>
      </h1>
      <a href="/system/bedivere/conformity" class="cs-backlink">← tutte le sezioni</a>
    </div>

    <!-- ══ controllo: incidenti breach — countdown in ore ══ -->
    <section class="cs-control" class:cs-control--green={data.incidents.count === 0} class:cs-control--red={data.incidents.count > 0}>
      {#if data.incidents.count === 0}
        <div class="cs-okrow">
          <span class="cs-dot cs-dot--green"></span>
          <span class="cs-text">Incidenti breach — nessuno aperto</span>
        </div>
      {:else}
        <h2 class="cs-control-title">Incidenti breach aperti — il clock legale delle 72 ore è in corsa</h2>
        <ul class="cs-incident-list">
          {#each data.incidents.open.slice(0, 5) as incident}
            <li class="cs-incident">
              <div class="cs-incident-main">
                <span class="cs-incident-title">{incident.title}</span>
                <span class="cs-note">stato: {incident.state}</span>
              </div>
              <div class="cs-incident-side">
                {#if incident.hours_remaining !== null}
                  <span class="cs-countdown" class:cs-countdown--urgent={incident.hours_remaining < 12}>
                    mancano {incident.hours_remaining}h alla scadenza autorità
                  </span>
                {/if}
                <a href="/system/bedivere/security_incidents" class="cs-link">apri il workflow →</a>
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <!-- ══ controllo: anomalie non prese in carico ══ -->
    <section
      class="cs-control"
      class:cs-control--green={data.anomalies.untriaged.total === 0}
      class:cs-control--red={data.anomalies.untriaged.total > 0 && data.anomalies.untriaged.CRITICAL + data.anomalies.untriaged.HIGH > 0}
      class:cs-control--amber={data.anomalies.untriaged.total > 0 && data.anomalies.untriaged.CRITICAL + data.anomalies.untriaged.HIGH === 0}
    >
      {#if data.anomalies.untriaged.total === 0}
        <div class="cs-okrow">
          <span class="cs-dot cs-dot--green"></span>
          <span class="cs-text">Anomalie — nessuna in attesa di triage{#if data.anomalies.in_charge.total > 0}&nbsp;({data.anomalies.in_charge.total} già in lavorazione){/if}</span>
        </div>
      {:else}
        <h2 class="cs-control-title">Anomalie in attesa di triage — il rilevatore le ha prodotte, qualcuno deve deciderle</h2>
        <div class="cs-buckets">
          {#each [['CRITICAL', 'critiche'], ['HIGH', 'alte'], ['MEDIUM', 'medie'], ['LOW', 'basse']] as sev}
            {#if data.anomalies.untriaged[sev[0]] > 0}
              <div class="cs-bucket">
                <span class="cs-bucket-num">{data.anomalies.untriaged[sev[0]]}</span>
                <span class="cs-bucket-label">{sev[1]}</span>
              </div>
            {/if}
          {/each}
          {#if data.anomalies.in_charge.total > 0}
            <div class="cs-bucket cs-bucket--mute">
              <span class="cs-bucket-num">{data.anomalies.in_charge.total}</span>
              <span class="cs-bucket-label">già in lavorazione</span>
            </div>
          {/if}
        </div>
        <div class="cs-actions">
          <a href="/system/bedivere/security_anomalies" class="cs-link">apri l'elenco delle anomalie per il triage →</a>
        </div>
      {/if}
    </section>

    <!-- ══ trend 30 giorni ══ -->
    <section class="cs-panel">
      <h2 class="cs-control-title">Anomalie rilevate — ultimi 30 giorni</h2>
      <div class="cs-trend">
        <SparklineBars
          buckets={trendBuckets(data.trend)}
          bucketUnit="day"
          series={[{ field: 'count', color: 'fill-red-500', label: 'anomalie' }]}
        />
      </div>
    </section>
  {/if}
</div>

<style>
  /* Scoped and self-contained — see the doctrine note in the script block. */
  .cs-page {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
    padding: 1.5rem;
  }

  .cs-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 1rem;
  }
  .cs-title { font-size: 1.125rem; font-weight: 600; margin: 0; }
  .cs-tone--red { color: light-dark(#dc2626, #f87171); }
  .cs-tone--amber { color: light-dark(#d97706, #fbbf24); }
  .cs-tone--green { color: light-dark(#059669, #34d399); }
  .cs-backlink {
    font-size: 0.75rem;
    color: hsl(var(--muted-foreground, 215 16% 47%));
    text-decoration: none;
  }
  .cs-backlink:hover { text-decoration: underline; }

  /* ── controls ── */
  .cs-control {
    border-radius: 0.5rem;
    border: 1px solid hsl(var(--border, 214 32% 91%));
    padding: 1rem;
  }
  .cs-control--green {
    border-color: rgba(16, 185, 129, 0.6);
    background: rgba(16, 185, 129, 0.05);
  }
  .cs-control--red {
    border-color: rgba(239, 68, 68, 0.7);
    background: rgba(239, 68, 68, 0.05);
  }
  .cs-control--amber {
    border-color: rgba(245, 158, 11, 0.7);
    background: rgba(245, 158, 11, 0.05);
  }
  .cs-control-title { font-size: 0.875rem; font-weight: 500; margin: 0; }
  .cs-okrow { display: flex; align-items: center; gap: 0.5rem; }
  .cs-text { font-size: 0.875rem; }

  .cs-dot {
    display: inline-block;
    height: 0.5rem;
    width: 0.5rem;
    border-radius: 9999px;
    flex-shrink: 0;
  }
  .cs-dot--green { background: #10b981; }

  /* ── incidents ── */
  .cs-incident-list {
    margin: 0.75rem 0 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .cs-incident {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    border-radius: 0.375rem;
    border: 1px solid rgba(239, 68, 68, 0.4);
    background: hsl(var(--card, 0 0% 100%));
    padding: 0.5rem 0.75rem;
  }
  .cs-incident-main { min-width: 0; }
  .cs-incident-title {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.875rem;
    font-weight: 500;
  }
  .cs-incident-side { display: flex; align-items: center; gap: 0.75rem; }
  .cs-countdown {
    font-size: 0.875rem;
    font-weight: 600;
    color: light-dark(#d97706, #fbbf24);
  }
  .cs-countdown--urgent { color: light-dark(#dc2626, #f87171); }

  /* ── severity buckets ── */
  .cs-buckets {
    margin-top: 0.75rem;
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }
  .cs-bucket {
    border-radius: 0.375rem;
    border: 1px solid hsl(var(--border, 214 32% 91%));
    background: hsl(var(--card, 0 0% 100%));
    padding: 0.5rem 0.75rem;
  }
  .cs-bucket--mute { opacity: 0.7; }
  .cs-bucket-num { font-size: 1.25rem; font-weight: 600; }
  .cs-bucket-label {
    margin-left: 0.25rem;
    font-size: 0.75rem;
    color: hsl(var(--muted-foreground, 215 16% 47%));
  }

  .cs-actions { margin-top: 0.75rem; display: flex; align-items: center; gap: 0.75rem; }
  .cs-link {
    font-size: 0.875rem;
    color: hsl(var(--primary, 200 98% 39%));
    text-decoration: none;
  }
  .cs-link:hover { text-decoration: underline; }

  /* ── trend panel ── */
  .cs-panel {
    border-radius: 0.5rem;
    border: 1px solid hsl(var(--border, 214 32% 91%));
    background: hsl(var(--card, 0 0% 100%));
    padding: 1rem;
  }
  .cs-trend { margin-top: 0.75rem; }

  /* ── text roles ── */
  .cs-note { font-size: 0.75rem; color: hsl(var(--muted-foreground, 215 16% 47%)); }
  .cs-error { font-size: 0.875rem; color: hsl(var(--destructive, 0 84% 60%)); }
</style>
