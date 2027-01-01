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
   *
   * Styling doctrine (measured 2027-01-01): a remote chunk can NOT rely on
   * the host shell's tailwind utilities — they are tree-shaken to the
   * shell's own usage, so presence is a lottery (`bg-red-500/5` exists,
   * `bg-emerald-500/5` does not). All structural and color styling here is
   * SCOPED CSS compiled into the chunk; semantic host tokens are consumed
   * as CSS variables (hsl(var(--…))) which are runtime-defined and never
   * tree-shaken.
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

  const BUILT_SECTIONS = new Set(['security', 'documents', 'integrity']);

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
</script>

<div class="cc-page">
  {#if posture.status === 'loading'}
    <p class="cc-note">Caricamento della postura…</p>
  {:else if posture.status === 'denied'}
    <p class="cc-note">Non hai il permesso di leggere la postura di conformità. Chiedi l'assegnazione del ruolo al tuo amministratore.</p>
  {:else if posture.status === 'error'}
    <p class="cc-error">La postura non è raggiungibile in questo momento — riprova tra poco.</p>
  {:else}
    {@const data = posture.data}

    <!-- ══ LA STRISCIA — solo ciò che richiede azione ORA ══ -->
    {#if data.strip.length === 0}
      <div class="cc-strip cc-strip--green">
        <span class="cc-dot cc-dot--green"></span>
        <span class="cc-strip-text--green">Nessuna criticità aperta — la piattaforma è in ordine.</span>
      </div>
    {:else}
      <div class="cc-strip cc-strip--red">
        {#each data.strip as entry}
          <a href={entry.href} class="cc-strip-entry">
            <span class="cc-dot cc-dot--red"></span>
            {entry.label} →
          </a>
        {/each}
      </div>
    {/if}

    <!-- ══ LA GRIGLIA 3×3 — worst-case, una headline, verde compresso ══ -->
    <div class="cc-grid">
      {#each SECTION_ORDER as [key, label]}
        {@const card = data.sections[key]}
        {#if card}
          {@const built = BUILT_SECTIONS.has(key)}
          <svelte:element
            this={built ? 'a' : 'div'}
            href={built ? card.href : undefined}
            class="cc-card cc-card--{card.state}"
            class:cc-card--clickable={built}
            class:cc-card--mute={!built}
          >
            <div class="cc-card-head">
              <span class="cc-card-title">{label}</span>
              <span class="cc-dot cc-dot--{card.state === 'neutral' ? 'mute' : card.state}"></span>
            </div>
            <div class="cc-card-body">
              {#if card.state === 'green'}
                <span class="cc-text--green">Tutto in ordine</span>
              {:else if card.state === 'neutral'}
                <span class="cc-note">In costruzione — la sezione arriva con la sua fetta di lavoro</span>
              {:else if card.headline}
                <span class="cc-headline">{card.headline}</span>
              {:else}
                <span class="cc-note">—</span>
              {/if}
            </div>
          </svelte:element>
        {/if}
      {/each}
    </div>

    <p class="cc-footnote">
      Postura composta dal server {new Date(data.generated_at).toLocaleTimeString()} — verde compresso per scelta: se è a posto non serve altro.
    </p>
  {/if}
</div>

<style>
  /*
   * Scoped and self-contained — the chunk carries these rules into any host.
   * Semantic colors are the fixed palette of the conformity semantics
   * (red = action required, amber = attention, green = in order); host
   * tokens are used for neutral chrome (text, borders, card surfaces).
   */
  .cc-page {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    padding: 1.5rem;
  }

  /* ── the strip ── */
  .cc-strip {
    display: flex;
    border-radius: 0.5rem;
    border: 1px solid;
    padding: 0.5rem 1rem;
  }
  .cc-strip--green {
    align-items: center;
    gap: 0.5rem;
    border-color: rgba(16, 185, 129, 0.6);
    background: rgba(16, 185, 129, 0.06);
  }
  .cc-strip--red {
    flex-direction: column;
    gap: 0.375rem;
    border-color: rgba(239, 68, 68, 0.6);
    background: rgba(239, 68, 68, 0.05);
    padding: 0.75rem 1rem;
  }
  .cc-strip-entry {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.875rem;
    color: light-dark(#b91c1c, #fca5a5);
    text-decoration: none;
  }
  .cc-strip-entry:hover { text-decoration: underline; }
  .cc-strip-text--green { font-size: 0.875rem; color: light-dark(#047857, #6ee7b7); }

  /* ── the dots ── */
  .cc-dot {
    display: inline-block;
    height: 0.5rem;
    width: 0.5rem;
    border-radius: 9999px;
    flex-shrink: 0;
  }
  .cc-dot--red { background: #ef4444; }
  .cc-dot--amber { background: #f59e0b; }
  .cc-dot--green { background: #10b981; }
  .cc-dot--mute { background: hsl(var(--muted-foreground, 215 16% 47%) / 0.4); }

  /* ── the 3×3 grid ── */
  .cc-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 1rem;
  }
  @media (min-width: 640px) {
    .cc-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (min-width: 1280px) {
    .cc-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  }

  /* ── the cards ── */
  .cc-card {
    display: flex;
    min-height: 7rem;
    flex-direction: column;
    justify-content: space-between;
    border-radius: 0.5rem;
    border: 1px solid hsl(var(--border, 214 32% 91%));
    background: hsl(var(--card, 0 0% 100%));
    padding: 1rem;
    text-decoration: none;
    color: inherit;
    transition: box-shadow 0.15s ease;
  }
  .cc-card--clickable:hover { box-shadow: 0 4px 12px light-dark(rgba(0, 0, 0, 0.12), rgba(0, 0, 0, 0.5)); }
  .cc-card--mute { opacity: 0.7; }
  .cc-card--red {
    border-color: rgba(239, 68, 68, 0.7);
    background: rgba(239, 68, 68, 0.05);
  }
  .cc-card--amber {
    border-color: rgba(245, 158, 11, 0.7);
    background: rgba(245, 158, 11, 0.05);
  }
  .cc-card--green {
    border-color: rgba(16, 185, 129, 0.6);
    background: rgba(16, 185, 129, 0.05);
  }

  .cc-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .cc-card-head .cc-dot { height: 0.625rem; width: 0.625rem; }
  .cc-card-title { font-size: 0.875rem; font-weight: 500; }
  .cc-card-body { margin-top: 0.75rem; font-size: 0.75rem; }
  .cc-headline { font-size: 0.75rem; font-weight: 500; }

  /* ── text roles ── */
  .cc-note { font-size: 0.75rem; color: hsl(var(--muted-foreground, 215 16% 47%)); }
  .cc-error { font-size: 0.875rem; color: hsl(var(--destructive, 0 84% 60%)); }
  .cc-text--green { font-size: 0.75rem; color: light-dark(#047857, #6ee7b7); }
  .cc-footnote {
    font-size: 11px;
    color: hsl(var(--muted-foreground, 215 16% 47%));
  }
</style>
