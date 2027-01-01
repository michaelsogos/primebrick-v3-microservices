<script lang="ts">
  /**
   * ConformityPage — the bedivere module's conformity surface
   * (`/system/bedivere/conformity`, P6-M5 arch-compliance-center-document-generation).
   *
   * The honest first slice of the conformity-center seed, composing ONLY the
   * standard entity APIs (zero custom RPC — contract item 9):
   *
   *   A. compliance archive — the custody artifact rows (doppia custodia
   *      D2-A) with authenticated download through the dedicated action;
   *   B. privacy posture — what the fleet DECLARES about its secured columns
   *      at registration (endpoints.fieldsecurity census via
   *      service_registry_ref) — the SAME source the GDPR registry document
   *      is generated from, consistent by construction;
   *   C. security anomaly evidence — counts from the security_anomaly
   *      entity surface.
   *
   * Copy enabling-binding (seed Q5, user-ratified): the page shows STATE and
   * EVIDENCE — never legal verdicts, never the word "certified". Every
   * section degrades honestly: 403 → permission state, empty → empty state,
   * never a fabricated number.
   */
  import { onMount } from 'svelte';
  import { Button, extJsonParse, extJsonStringify, type ModulePageHost } from '@primebrick/ui';

  let { ctx }: { ctx: ModulePageHost } = $props();
  const t = (key: string, params?: Record<string, unknown>) => ctx.i18n.t(key, params);

  // ── wire conversions ──────────────────────────────────────────────────
  /** ext-json carries integer tokens as bigint; `bytes` is number-domain. */
  const asNumber = (v: unknown): number => (typeof v === 'bigint' ? Number(v) : (v as number));

  type ArtifactRow = {
    uuid: string;
    file_name: string;
    template_code: string;
    generated_at: unknown;
    bytes: unknown;
    sha256: string;
  };

  type SectionState<T> =
    | { status: 'loading' }
    | { status: 'denied' }
    | { status: 'error' }
    | { status: 'ready'; rows: T };

  // ── section A — compliance archive ─────────────────────────────────────
  let archive = $state<SectionState<ArtifactRow[]>>({ status: 'loading' });
  let downloading = $state<string | null>(null);
  let downloadError = $state<string | null>(null);

  async function loadArchive(): Promise<void> {
    try {
      const res = await ctx.api('/api/v1/entities/compliance_artifact/list?limit=200&sort=-generated_at');
      if (res.status === 403) { archive = { status: 'denied' }; return; }
      if (!res.ok) { archive = { status: 'error' }; return; }
      const data = extJsonParse<{ rows?: ArtifactRow[] }>(await res.text());
      archive = { status: 'ready', rows: data.rows ?? [] };
    } catch {
      archive = { status: 'error' };
    }
  }

  async function downloadArtifact(row: ArtifactRow): Promise<void> {
    downloading = row.uuid;
    downloadError = null;
    try {
      const res = await ctx.api('/api/v1/actions/compliance_artifact_download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: extJsonStringify({ uuid: row.uuid }),
      });
      if (!res.ok) { downloadError = row.uuid; return; }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = row.file_name;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      downloadError = row.uuid;
    } finally {
      downloading = null;
    }
  }

  // ── section B — privacy posture (fleet-declared census) ───────────────
  type PostureFacts = {
    services_with_secured: number;
    entities_with_secured: number;
    secured_columns_total: number;
  };
  let posture = $state<SectionState<PostureFacts>>({ status: 'loading' });

  async function loadPosture(): Promise<void> {
    try {
      const res = await ctx.api('/api/v1/entities/service_registry_ref/list?limit=500');
      if (res.status === 403) { posture = { status: 'denied' }; return; }
      if (!res.ok) { posture = { status: 'error' }; return; }
      const data = extJsonParse<{
        rows?: Array<{
          code?: string;
          endpoints?: { fieldsecurity?: { entities?: Array<{ entity?: unknown; secured_columns?: unknown }> } };
        }>;
      }>(await res.text());
      // Union-merge semantics — the same derivation the GDPR registry
      // assembler applies (registry-federation-assembler): duplicate
      // registrations of one logical service merge, never double-count.
      const perService = new Map<string, Map<string, Set<string>>>();
      for (const row of data.rows ?? []) {
        const declared = row.endpoints?.fieldsecurity?.entities;
        if (!Array.isArray(declared) || typeof row.code !== 'string') continue;
        for (const e of declared) {
          if (typeof e?.entity !== 'string' || !Array.isArray(e?.secured_columns) || e.secured_columns.length === 0) continue;
          let entities = perService.get(row.code);
          if (!entities) { entities = new Map(); perService.set(row.code, entities); }
          let cols = entities.get(e.entity);
          if (!cols) { cols = new Set(); entities.set(e.entity, cols); }
          for (const c of e.secured_columns) if (typeof c === 'string') cols.add(c);
        }
      }
      const entityUnion = new Map<string, Set<string>>();
      let servicesWith = 0;
      for (const entities of perService.values()) {
        if (entities.size > 0) servicesWith++;
        for (const [entity, cols] of entities) {
          let u = entityUnion.get(entity);
          if (!u) { u = new Set(); entityUnion.set(entity, u); }
          for (const c of cols) u.add(c);
        }
      }
      let total = 0;
      for (const cols of entityUnion.values()) total += cols.size;
      posture = {
        status: 'ready',
        rows: {
          services_with_secured: servicesWith,
          entities_with_secured: entityUnion.size,
          secured_columns_total: total,
        },
      };
    } catch {
      posture = { status: 'error' };
    }
  }

  // ── section C — anomaly evidence ───────────────────────────────────────
  type AnomalyFacts = { total: number; by_type: Record<string, number> };
  let anomalies = $state<SectionState<AnomalyFacts>>({ status: 'loading' });

  async function loadAnomalies(): Promise<void> {
    try {
      const res = await ctx.api('/api/v1/entities/security_anomaly/list?limit=500&sort=-created_at');
      if (res.status === 403) { anomalies = { status: 'denied' }; return; }
      if (!res.ok) { anomalies = { status: 'error' }; return; }
      const data = extJsonParse<{ rows?: Array<{ anomaly_type?: string }> }>(await res.text());
      const rows = data.rows ?? [];
      const byType: Record<string, number> = {};
      for (const r of rows) {
        const key = r.anomaly_type ?? 'unknown';
        byType[key] = (byType[key] ?? 0) + 1;
      }
      anomalies = { status: 'ready', rows: { total: rows.length, by_type: byType } };
    } catch {
      anomalies = { status: 'error' };
    }
  }

  onMount(() => {
    void loadArchive();
    void loadPosture();
    void loadAnomalies();
  });

  // ── render helpers ─────────────────────────────────────────────────────
  function fmtDate(v: unknown): string {
    if (v == null) return '—';
    const d = v instanceof Date ? v : new Date(typeof v === 'bigint' ? Number(v) : (v as string | number));
    return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString();
  }
  function fmtBytes(v: unknown): string {
    const n = asNumber(v);
    if (!Number.isFinite(n)) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }
</script>

<div class="conformity-page">
  <header class="page-head">
    <h1>{t('bedivere.conformity.title')}</h1>
    <p class="subtitle">{t('bedivere.conformity.subtitle')}</p>
  </header>

  <!-- ── section A — compliance archive ─────────────────────────────── -->
  <section class="card">
    <h2>{t('bedivere.conformity.archive.title')}</h2>
    <p class="section-note">{t('bedivere.conformity.archive.note')}</p>

    {#if archive.status === 'loading'}
      <p class="state">{t('bedivere.conformity.state.loading')}</p>
    {:else if archive.status === 'denied'}
      <p class="state denied">{t('bedivere.conformity.state.denied')}</p>
    {:else if archive.status === 'error'}
      <p class="state error">{t('bedivere.conformity.state.error')}</p>
    {:else if archive.rows.length === 0}
      <p class="state">{t('bedivere.conformity.archive.empty')}</p>
    {:else}
      <table>
        <thead>
          <tr>
            <th>{t('bedivere.conformity.archive.col.file')}</th>
            <th>{t('bedivere.conformity.archive.col.template')}</th>
            <th>{t('bedivere.conformity.archive.col.generated')}</th>
            <th>{t('bedivere.conformity.archive.col.size')}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {#each archive.rows as row (row.uuid)}
            <tr>
              <td class="mono">{row.file_name}</td>
              <td>{row.template_code}</td>
              <td>{fmtDate(row.generated_at)}</td>
              <td>{fmtBytes(row.bytes)}</td>
              <td class="actions">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={downloading === row.uuid}
                  onclick={() => void downloadArtifact(row)}
                >{t('bedivere.conformity.archive.download')}</Button>
                {#if downloadError === row.uuid}
                  <span class="state error">{t('bedivere.conformity.state.error')}</span>
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </section>

  <!-- ── section B — privacy posture ─────────────────────────────────── -->
  <section class="card">
    <h2>{t('bedivere.conformity.posture.title')}</h2>
    <p class="section-note">{t('bedivere.conformity.posture.note')}</p>

    {#if posture.status === 'loading'}
      <p class="state">{t('bedivere.conformity.state.loading')}</p>
    {:else if posture.status === 'denied'}
      <p class="state denied">{t('bedivere.conformity.state.denied')}</p>
    {:else if posture.status === 'error'}
      <p class="state error">{t('bedivere.conformity.state.error')}</p>
    {:else}
      <div class="stats">
        <div class="stat">
          <span class="stat-value">{posture.rows.services_with_secured}</span>
          <span class="stat-label">{t('bedivere.conformity.posture.services')}</span>
        </div>
        <div class="stat">
          <span class="stat-value">{posture.rows.entities_with_secured}</span>
          <span class="stat-label">{t('bedivere.conformity.posture.entities')}</span>
        </div>
        <div class="stat">
          <span class="stat-value">{posture.rows.secured_columns_total}</span>
          <span class="stat-label">{t('bedivere.conformity.posture.columns')}</span>
        </div>
      </div>
    {/if}
  </section>

  <!-- ── section C — anomaly evidence ────────────────────────────────── -->
  <section class="card">
    <h2>{t('bedivere.conformity.anomalies.title')}</h2>
    <p class="section-note">{t('bedivere.conformity.anomalies.note')}</p>

    {#if anomalies.status === 'loading'}
      <p class="state">{t('bedivere.conformity.state.loading')}</p>
    {:else if anomalies.status === 'denied'}
      <p class="state denied">{t('bedivere.conformity.state.denied')}</p>
    {:else if anomalies.status === 'error'}
      <p class="state error">{t('bedivere.conformity.state.error')}</p>
    {:else if anomalies.rows.total === 0}
      <p class="state">{t('bedivere.conformity.anomalies.empty')}</p>
    {:else}
      <div class="stats">
        <div class="stat">
          <span class="stat-value">{anomalies.rows.total}</span>
          <span class="stat-label">{t('bedivere.conformity.anomalies.total')}</span>
        </div>
        {#each Object.entries(anomalies.rows.by_type) as [type, count] (type)}
          <div class="stat">
            <span class="stat-value">{count}</span>
            <span class="stat-label mono">{type}</span>
          </div>
        {/each}
      </div>
    {/if}
  </section>
</div>

<style>
  .conformity-page {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
    padding: 1.5rem;
    max-width: 72rem;
  }
  .page-head h1 {
    font-size: 1.5rem;
    font-weight: 600;
    margin: 0;
  }
  .subtitle {
    color: var(--muted-foreground, #6b7280);
    margin: 0.25rem 0 0;
  }
  .card {
    border: 1px solid var(--border, #e5e7eb);
    border-radius: 0.5rem;
    padding: 1.25rem;
    background: var(--card, #fff);
  }
  .card h2 {
    font-size: 1.125rem;
    font-weight: 600;
    margin: 0 0 0.25rem;
  }
  .section-note {
    color: var(--muted-foreground, #6b7280);
    font-size: 0.875rem;
    margin: 0 0 1rem;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;
  }
  th {
    text-align: left;
    font-weight: 500;
    color: var(--muted-foreground, #6b7280);
    padding: 0.5rem 0.75rem;
    border-bottom: 1px solid var(--border, #e5e7eb);
  }
  td {
    padding: 0.625rem 0.75rem;
    border-bottom: 1px solid var(--border, #f3f4f6);
  }
  .mono {
    font-family: ui-monospace, monospace;
    font-size: 0.8125rem;
  }
  .actions {
    text-align: right;
    white-space: nowrap;
  }
  .state {
    color: var(--muted-foreground, #6b7280);
    font-size: 0.875rem;
    padding: 0.75rem 0;
    margin: 0;
  }
  .state.denied {
    color: var(--warning-foreground, #b45309);
  }
  .state.error {
    color: var(--destructive, #dc2626);
  }
  .stats {
    display: flex;
    gap: 1rem;
    flex-wrap: wrap;
  }
  .stat {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    border: 1px solid var(--border, #e5e7eb);
    border-radius: 0.5rem;
    padding: 0.875rem 1.25rem;
    min-width: 8rem;
  }
  .stat-value {
    font-size: 1.5rem;
    font-weight: 600;
  }
  .stat-label {
    font-size: 0.8125rem;
    color: var(--muted-foreground, #6b7280);
  }
</style>
