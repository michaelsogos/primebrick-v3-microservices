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
   */
  import { onMount } from 'svelte';
  import { Button, extJsonParse, SparklineBars, type ModulePageHost } from '@primebrick/ui';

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

  async function load(): Promise<void> {
    try {
      const res = await ctx.api('/api/v1/actions/conformity_posture', { method: 'POST', body: '{"section":"security"}' });
      if (res.status === 403) { posture = { status: 'denied' }; return; }
      if (!res.ok) { posture = { status: 'error' }; return; }
      const data = extJsonParse<Section>(await res.text());
      posture = { status: 'ready', data };
    } catch {
      posture = { status: 'error' };
    }
  }

  onMount(load);

  const trendBuckets = (trend: { day: string; count: number }[]) =>
    trend.map((t) => ({ bucket_start: t.day, count: t.count }));

  const stateTone = (state: string) =>
    state === 'red' ? 'text-red-600 dark:text-red-400'
    : state === 'amber' ? 'text-amber-600 dark:text-amber-400'
    : 'text-emerald-600 dark:text-emerald-400';
</script>

<div class="flex flex-col gap-6 p-6">
  {#if posture.status === 'loading'}
    <p class="text-sm text-muted-foreground">Caricamento della sezione…</p>
  {:else if posture.status === 'denied'}
    <p class="text-sm text-muted-foreground">Non hai il permesso di leggere la postura di sicurezza.</p>
  {:else if posture.status === 'error'}
    <p class="text-sm text-destructive">La sezione non è raggiungibile in questo momento — riprova tra poco.</p>
  {:else}
    {@const data = posture.data}

    <div class="flex items-baseline justify-between gap-4">
      <h1 class="text-lg font-semibold">
        Sicurezza — <span class={stateTone(data.state)}>{data.state === 'red' ? 'attenzione richiesta' : data.state === 'amber' ? 'da presidiare' : 'in ordine'}</span>
      </h1>
      <a href="/system/bedivere/conformity" class="text-xs text-muted-foreground hover:underline">← tutte le sezioni</a>
    </div>

    <!-- ══ controllo: incidenti breach — countdown in ore ══ -->
    <section class="rounded-lg border p-4 {data.incidents.count === 0 ? 'border-emerald-500/60 bg-emerald-500/5' : 'border-red-500/70 bg-red-500/5'}">
      {#if data.incidents.count === 0}
        <div class="flex items-center gap-2">
          <span class="inline-block h-2 w-2 rounded-full bg-emerald-500"></span>
          <span class="text-sm">Incidenti breach — nessuno aperto</span>
        </div>
      {:else}
        <h2 class="text-sm font-medium">Incidenti breach aperti — il clock legale delle 72 ore è in corsa</h2>
        <ul class="mt-3 flex flex-col gap-2">
          {#each data.incidents.open.slice(0, 5) as incident}
            <li class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-500/40 bg-card px-3 py-2">
              <div class="min-w-0">
                <span class="block truncate text-sm font-medium">{incident.title}</span>
                <span class="text-xs text-muted-foreground">stato: {incident.state}</span>
              </div>
              <div class="flex items-center gap-3">
                {#if incident.hours_remaining !== null}
                  <span class="text-sm font-semibold {incident.hours_remaining < 12 ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'}">
                    mancano {incident.hours_remaining}h alla scadenza autorità
                  </span>
                {/if}
                <a href="/system/bedivere/security_incidents" class="text-xs text-primary hover:underline">apri il workflow →</a>
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <!-- ══ controllo: anomalie non prese in carico ══ -->
    <section class="rounded-lg border p-4 {data.anomalies.untriaged.total === 0 ? 'border-emerald-500/60 bg-emerald-500/5' : data.anomalies.untriaged.CRITICAL + data.anomalies.untriaged.HIGH > 0 ? 'border-red-500/70 bg-red-500/5' : 'border-amber-500/70 bg-amber-500/5'}">
      {#if data.anomalies.untriaged.total === 0}
        <div class="flex items-center gap-2">
          <span class="inline-block h-2 w-2 rounded-full bg-emerald-500"></span>
          <span class="text-sm">Anomalie — nessuna in attesa di triage{#if data.anomalies.in_charge.total > 0}&nbsp;({data.anomalies.in_charge.total} già in lavorazione){/if}</span>
        </div>
      {:else}
        <h2 class="text-sm font-medium">Anomalie in attesa di triage — il rilevatore le ha prodotte, qualcuno deve deciderle</h2>
        <div class="mt-3 flex flex-wrap gap-3">
          {#each [['CRITICAL', 'critiche'], ['HIGH', 'alte'], ['MEDIUM', 'medie'], ['LOW', 'basse']] as sev}
            {#if data.anomalies.untriaged[sev[0]] > 0}
              <div class="rounded-md border border-border/60 bg-card px-3 py-2">
                <span class="text-xl font-semibold">{data.anomalies.untriaged[sev[0]]}</span>
                <span class="ml-1 text-xs text-muted-foreground">{sev[1]}</span>
              </div>
            {/if}
          {/each}
          {#if data.anomalies.in_charge.total > 0}
            <div class="rounded-md border border-border/40 bg-card/50 px-3 py-2 opacity-70">
              <span class="text-xl font-semibold">{data.anomalies.in_charge.total}</span>
              <span class="ml-1 text-xs text-muted-foreground">già in lavorazione</span>
            </div>
          {/if}
        </div>
        <div class="mt-3 flex items-center gap-3">
          <a href="/system/bedivere/security_anomalies" class="text-sm text-primary hover:underline">apri l'elenco delle anomalie per il triage →</a>
        </div>
      {/if}
    </section>

    <!-- ══ trend 30 giorni ══ -->
    <section class="rounded-lg border border-border/60 bg-card p-4">
      <h2 class="text-sm font-medium">Anomalie rilevate — ultimi 30 giorni</h2>
      <div class="mt-3">
        <SparklineBars
          buckets={trendBuckets(data.trend)}
          bucketUnit="day"
          series={[{ field: 'count', color: 'fill-red-500', label: 'anomalie' }]}
        />
      </div>
    </section>
  {/if}
</div>
