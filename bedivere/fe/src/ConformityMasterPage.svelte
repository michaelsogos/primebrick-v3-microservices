<script lang="ts">
  /**
   * ConformityMasterPage — `/system/bedivere/conformity`: the master grid of
   * the conformity center (arch-conformity-center DESIGN TIC DEFINITIVO
   * 2027-01-01, ratifica utente: layout 3×3, "per il resto tutto corretto").
   *
   * Semantics binding (user verbatim 2027-01-01):
   *   - the strip carries ONLY what requires action NOW, urgency-ordered;
   *     when everything is fine it is one green line tall;
   *   - every card is worst-case reduced, one headline at most — green is
   *     compressed, zero detail: "se è OK è OK";
   *   - a neutral (not-yet-built) section declares itself honestly — never
   *     a fabricated green.
   *
   * Data plane: the conformity_posture action (server-side SQL aggregation
   * — never client-side row counting).
   */
  import { onMount } from 'svelte';
  import { extJsonParse, type ModulePageHost } from '@primebrick/ui';

  let { ctx }: { ctx: ModulePageHost } = $props();

  type SectionCard = { state: string; headline: string | null; href: string };
  type StripEntry = { kind: string; label: string; href: string; urgency_rank: number };
  type Master = { generated_at: string; sections: Record<string, SectionCard>; strip: StripEntry[] };

  let posture = $state<{ status: 'loading' } | { status: 'denied' } | { status: 'error' } | { status: 'ready'; data: Master }>({ status: 'loading' });

  const SECTION_ORDER = [
    ['security', 'Sicurezza'],
    ['identity', 'Identità e accessi'],
    ['privacy', 'Privacy e dati personali'],
    ['integrity', 'Integrità e audit'],
    ['keys', 'Chiavi e crittografia'],
    ['files', 'File e antivirus'],
    ['dr', 'Disaster recovery'],
    ['accessibility', 'Accessibilità'],
    ['documents', 'Documenti ed evidenze'],
  ] as const;

  const BUILT_SECTIONS = new Set(['security', 'documents']);

  async function load(): Promise<void> {
    try {
      const res = await ctx.api('/api/v1/actions/conformity_posture', { method: 'POST', body: '{}' });
      if (res.status === 403) { posture = { status: 'denied' }; return; }
      if (!res.ok) { posture = { status: 'error' }; return; }
      const data = extJsonParse<Master>(await res.text());
      posture = { status: 'ready', data };
    } catch {
      posture = { status: 'error' };
    }
  }

  onMount(load);

  const stateColor = (state: string) =>
    state === 'red' ? 'border-red-500/70 bg-red-500/5'
    : state === 'amber' ? 'border-amber-500/70 bg-amber-500/5'
    : state === 'green' ? 'border-emerald-500/60 bg-emerald-500/5'
    : 'border-border/60 bg-card';

  const stateDot = (state: string) =>
    state === 'red' ? 'bg-red-500'
    : state === 'amber' ? 'bg-amber-500'
    : state === 'green' ? 'bg-emerald-500'
    : 'bg-muted-foreground/40';
</script>

<div class="flex flex-col gap-5 p-6">
  {#if posture.status === 'loading'}
    <p class="text-sm text-muted-foreground">Caricamento della postura…</p>
  {:else if posture.status === 'denied'}
    <p class="text-sm text-muted-foreground">Non hai il permesso di leggere la postura di conformità. Chiedi l'assegnazione del ruolo al tuo amministratore.</p>
  {:else if posture.status === 'error'}
    <p class="text-sm text-destructive">La postura non è raggiungibile in questo momento — riprova tra poco.</p>
  {:else}
    {@const data = posture.data}

    <!-- ══ LA STRISCIA — solo ciò che richiede azione ORA ══ -->
    {#if data.strip.length === 0}
      <div class="flex items-center gap-2 rounded-lg border border-emerald-500/60 bg-emerald-500/5 px-4 py-2">
        <span class="inline-block h-2 w-2 rounded-full bg-emerald-500"></span>
        <span class="text-sm text-emerald-700 dark:text-emerald-300">Nessuna criticità aperta — la piattaforma è in ordine.</span>
      </div>
    {:else}
      <div class="flex flex-col gap-1.5 rounded-lg border border-red-500/60 bg-red-500/5 px-4 py-3">
        {#each data.strip as entry}
          <a href={entry.href} class="flex items-center gap-2 text-sm text-red-700 hover:underline dark:text-red-300">
            <span class="inline-block h-2 w-2 shrink-0 rounded-full bg-red-500"></span>
            {entry.label} →
          </a>
        {/each}
      </div>
    {/if}

    <!-- ══ LA GRIGLIA 3×3 — worst-case, una headline, verde compresso ══ -->
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {#each SECTION_ORDER as [key, label]}
        {@const card = data.sections[key]}
        {#if card}
          {@const built = BUILT_SECTIONS.has(key)}
          {@const clickable = built}
          <svelte:element
            this={clickable ? 'a' : 'div'}
            href={clickable ? card.href : undefined}
            class="flex min-h-[7rem] flex-col justify-between rounded-lg border p-4 transition-shadow {stateColor(card.state)} {clickable ? 'hover:shadow-md' : 'opacity-70'}"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm font-medium">{label}</span>
              <span class="inline-block h-2.5 w-2.5 shrink-0 rounded-full {stateDot(card.state)}"></span>
            </div>
            <div class="mt-3">
              {#if card.state === 'green'}
                <span class="text-xs text-emerald-700 dark:text-emerald-300">Tutto in ordine</span>
              {:else if card.state === 'neutral'}
                <span class="text-xs text-muted-foreground">In costruzione — la sezione arriva con la sua fetta di lavoro</span>
              {:else if card.headline}
                <span class="text-xs font-medium">{card.headline}</span>
              {:else}
                <span class="text-xs text-muted-foreground">—</span>
              {/if}
            </div>
          </svelte:element>
        {/if}
      {/each}
    </div>

    <p class="text-[11px] text-muted-foreground">
      Postura composta dal server {new Date(data.generated_at).toLocaleTimeString()} — verde compresso per scelta: se è a posto non serve altro.
    </p>
  {/if}
</div>
