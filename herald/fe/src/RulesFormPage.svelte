<script lang="ts">
  /**
   * RulesFormPage — module-owned (herald) remote form page for
   * `/system/herald/rules/create` and `/rules/[uuid]`.
   *
   * The notification rule is the SETTING that arms a job-handler trigger
   * (arch-notification-system S2): this form is where the admin authors it —
   * the ratified UX requirements (2026-12-17 + S3 event mode): template picker over herald's
   * own catalog WITH preview, language mode fixed/actor orthogonal to the
   * template (fixed default en), recipients 1..N editor (the rule's purpose),
   * census-driven event picker, variables mapper onto the event payload.
   *
   * Data sources:
   *   - templates catalog — herald's own entity surface (ctx.api)
   *   - events census — `GET /api/v1/modules` through the host api slot
   *     (ctx.components.hostApi): the events vocabulary is census-driven,
   *     never a closed hardcoded list
   *   - the record itself on detail routes (ctx.components.params.uuid)
   *
   * Rendering boundaries: chrome is host-owned; buttons import the vendored
   * `@primebrick/ui` Button inline — the vendor plane makes it the SAME
   * module instance as the host's, so inline children snippets are safe
   * (the HostLeaf `label`-prop pattern never rendered: ui Button only
   * renders its `children` snippet — ai module precedent).
   */
  import { onMount, untrack } from 'svelte';
  import { Button, extJsonStringify, notifyParentAndClose, type ModulePageHost, extJsonParse } from '@primebrick/ui';
  import type { HeraldComponents } from './host-contract';

  let { ctx }: { ctx: ModulePageHost } = $props();
  const t = (key: string, params?: Record<string, unknown>) => ctx.i18n.t(key, params);

  const isCreate = $derived(ctx.nav.kind === 'create');
  const uuid = $derived((ctx.components as HeraldComponents | undefined)?.params?.uuid);

  // ── form state ─────────────────────────────────────────────────────────
  type RecipientRow = { mode: 'static' | 'event'; value: string };
  type VariableRow = { key: string; mode: 'static' | 'event'; value: string };

  let name = $state('');
  let eventSubject = $state('');
  let templateCode = $state('');
  let languageMode = $state<'fixed' | 'actor' | 'event'>('fixed');
  let language = $state('en-US');
  let recipients = $state<RecipientRow[]>([{ mode: 'static', value: '' }]);
  let variables = $state<VariableRow[]>([]);
  let filterJson = $state('');
  let showAdvanced = $state(false);
  let version = $state(0);
  let loading = $state(untrack(() => !isCreate));
  let busy = $state(false);

  // ── catalogs ───────────────────────────────────────────────────────────
  type TemplateRow = { code: string; language_iso: string; subject: string | null; body_html: string | null; body_text: string | null };
  type EmitDecl = { subject: string; label_key?: string; description_key?: string };

  let templates = $state<TemplateRow[]>([]);
  let emits = $state<EmitDecl[]>([]);
  // The census payload carries `labels` — the flat key→value graph resolved
  // SERVER-SIDE in the caller's language: event label_keys belong to the
  // emitting modules' own schemas (never herald's), so this graph is the only
  // honest resolution source a cross-module picker can use.
  let censusLabels = $state<Record<string, string>>({});
  let catalogsReady = $state(false);

  const hostApi = $derived(
    (ctx.components as Record<string, unknown> | undefined)?.hostApi as
      | ((path: string, init?: RequestInit) => Promise<Response>)
      | undefined,
  );

  onMount(() => {
    void (async () => {
      try {
        const tplRes = await ctx.api('/api/v1/entities/email_template/list?limit=500');
        if (tplRes.ok) {
          const data = extJsonParse<any>(await tplRes.text());
          templates = (data.rows ?? []) as TemplateRow[];
        }
        if (hostApi) {
          const modRes = await hostApi('/api/v1/modules');
          if (modRes.ok) {
            const data = extJsonParse<any>(await modRes.text());
            emits = (data.modules ?? []).flatMap((m: any) =>
              (m.events?.emits ?? []).map((e: any) => ({ subject: e.subject, label_key: e.label_key, description_key: e.description_key })),
            );
            censusLabels = (data.labels ?? {}) as Record<string, string>;
          }
        }
      } catch {
        // catalog degradation is non-fatal — the selects render empty and
        // validation blocks submission until values exist.
      } finally {
        catalogsReady = true;
      }
      if (!isCreate && uuid) {
        try {
          const res = await ctx.api(`/api/v1/entities/notification_rule/${uuid}`);
          if (!res.ok) throw new Error(`LOAD_FAILED:${res.status}`);
          const row = extJsonParse<any>(await res.text()) as Record<string, any>;
          name = (row.name as string) ?? '';
          eventSubject = (row.event_subject as string) ?? '';
          templateCode = (row.template_code as string) ?? '';
          languageMode = row.language_mode === 'actor' || row.language_mode === 'event' ? row.language_mode : 'fixed';
          language = (row.language as string) ?? 'en-US';
          recipients = Array.isArray(row.recipients) && row.recipients.length > 0
            ? row.recipients.map((r: any) =>
                r?.kind === 'path'
                  ? { mode: 'event' as const, value: (r.path as string) ?? '' }
                  : { mode: 'static' as const, value: (r?.value as string) ?? '' },
              )
            : [{ mode: 'static', value: '' }];
          variables = row.variables_map && typeof row.variables_map === 'object'
            ? Object.entries(row.variables_map as Record<string, any>).map(([key, v]) =>
                v?.kind === 'path'
                  ? { key, mode: 'event' as const, value: (v.path as string) ?? '' }
                  : { key, mode: 'static' as const, value: v?.value == null ? '' : String(v.value) },
              )
            : [];
          filterJson = row.filter == null ? '' : extJsonStringify(row.filter, 2);
          version = Number(row.version ?? 0);
        } catch (e) {
          ctx.notify({
            impact: 'MEDIUM',
            message: e instanceof Error ? e.message : 'LOAD_FAILED',
            scope: 'rules',
          });
        } finally {
          loading = false;
        }
      }
    })();
  });

  // ── derived catalogs ───────────────────────────────────────────────────
  const templateCodes = $derived([...new Set(templates.map((r) => r.code))].sort((a, b) => a.localeCompare(b)));
  const languagesForTemplate = $derived(
    [...new Set(templates.filter((r) => r.code === templateCode).map((r) => r.language_iso))].sort((a, b) => a.localeCompare(b)),
  );

  /** The preview row: exact language match first, then en-US, then the first
   *  available — the render pipeline applies the same fallback spirit. */
  const previewTemplate = $derived.by(() => {
    const rows = templates.filter((r) => r.code === templateCode);
    if (rows.length === 0) return undefined;
    const wanted = languageMode === 'fixed' ? language : 'en-US';
    return rows.find((r) => r.language_iso === wanted) ?? rows.find((r) => r.language_iso === 'en-US') ?? rows[0];
  });

  /** Client-side preview substitution — static variables render their value,
   *  event-sourced variables show a marker (their value exists only when the
   *  event fires). Cosmetic preview only — never the render path. */
  const previewText = $derived.by(() => {
    if (!previewTemplate) return { subject: '', body: '' };
    const subst = (input: string) => {
      let out = input;
      for (const v of variables) {
        if (!v.key) continue;
        const replacement = v.mode === 'static' ? v.value : `‹${v.key}›`;
        out = out.split(`{{${v.key}}}`).join(replacement);
      }
      return out;
    };
    return {
      subject: subst(previewTemplate.subject ?? ''),
      body: subst(previewTemplate.body_text ?? previewTemplate.body_html?.replace(/<[^>]+>/g, ' ') ?? ''),
    };
  });

  // ── validation ─────────────────────────────────────────────────────────
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const PATH_RE = /^\$\.[A-Za-z0-9_.]+$/;

  const parsedFilter = $derived.by(() => {
    const raw = filterJson.trim();
    if (!raw) return { ok: true as const, value: null };
    try {
      const v = extJsonParse<any>(raw) as unknown;
      if (v === null || typeof v !== 'object' || Array.isArray(v)) return { ok: false as const };
      return { ok: true as const, value: v as Record<string, unknown> };
    } catch {
      return { ok: false as const };
    }
  });

  const validationError = $derived.by(() => {
    if (!eventSubject) return 'herald.rules.errors.event_required';
    if (!templateCode) return 'herald.rules.errors.template_required';
    if (languageMode === 'fixed' && !language.trim()) return 'herald.rules.errors.language_required';
    const liveRecipients = recipients.filter((r) => r.value.trim());
    if (liveRecipients.length === 0) return 'herald.rules.errors.recipients_required';
    for (const r of liveRecipients) {
      if (r.mode === 'static' && !EMAIL_RE.test(r.value.trim())) return 'herald.rules.errors.invalid_recipient_email';
      if (r.mode === 'event' && !PATH_RE.test(r.value.trim())) return 'herald.rules.errors.invalid_recipient_path';
    }
    for (const v of variables) {
      if (!v.key.trim() && v.value.trim()) return 'herald.rules.errors.variable_key_required';
      if (v.key.trim() && v.mode === 'event' && v.value.trim() && !PATH_RE.test(v.value.trim()))
        return 'herald.rules.errors.invalid_variable_path';
    }
    if (!parsedFilter.ok) return 'herald.rules.errors.invalid_filter_json';
    return null;
  });

  // ── rows editors ───────────────────────────────────────────────────────
  function addRecipient() {
    recipients = [...recipients, { mode: 'static', value: '' }];
  }
  function removeRecipient(i: number) {
    recipients = recipients.filter((_, idx) => idx !== i);
    if (recipients.length === 0) recipients = [{ mode: 'static', value: '' }];
  }
  function addVariable() {
    variables = [...variables, { key: '', mode: 'event', value: '' }];
  }
  function removeVariable(i: number) {
    variables = variables.filter((_, idx) => idx !== i);
  }

  // ── submit ─────────────────────────────────────────────────────────────
  async function submit() {
    if (validationError || !parsedFilter.ok) return;
    busy = true;
    try {
      const entity: Record<string, unknown> = {
        name: name.trim() || null,
        event_subject: eventSubject,
        channel: 'email',
        template_code: templateCode,
        language_mode: languageMode,
        language: languageMode === 'fixed' ? language.trim() : null,
        recipients: recipients
          .filter((r) => r.value.trim())
          .map((r) =>
            r.mode === 'static'
              ? { kind: 'const', value: r.value.trim() }
              : { kind: 'path', path: r.value.trim() },
          ),
        variables_map: Object.fromEntries(
          variables
            .filter((v) => v.key.trim())
            .map((v) => [
              v.key.trim(),
              v.mode === 'static' ? { kind: 'const', value: v.value } : { kind: 'path', path: v.value.trim() },
            ]),
        ),
        filter: parsedFilter.value,
      };

      const res = isCreate
        ? await ctx.api('/api/v1/entities/notification_rule', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: extJsonStringify({ entity }),
          })
        : await ctx.api(`/api/v1/entities/notification_rule/${uuid}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: extJsonStringify({ entity: { ...entity, version } }),
          });
      if (!res.ok) throw new Error(`SAVE_FAILED:${res.status}`);
      ctx.notify({
        impact: 'LOW',
        message: t(isCreate ? 'herald.rules.notifications.created' : 'herald.rules.notifications.updated'),
        scope: 'rules',
      });
      if (!notifyParentAndClose('primebrick_notification_rule_sync')) {
        window.location.assign('/system/herald/rules');
      }
    } catch (e) {
      ctx.notify({
        impact: 'MEDIUM',
        message: e instanceof Error ? e.message : 'SAVE_FAILED',
        scope: 'rules',
      });
    } finally {
      busy = false;
    }
  }

  const inputCls = 'border-input bg-background flex h-9 w-full rounded-md border px-3 text-sm';
  const labelCls = 'text-sm font-medium leading-none';
</script>

<div class="h-full p-2 sm:p-3 contain-layout">
  <div class="flex h-full w-full flex-col gap-4 min-h-0 overflow-hidden">
    <div class="flex min-h-0 flex-col overflow-y-auto">
      {#if loading}
        <p class="text-muted-foreground text-sm">{t('app.remote_page.loading')}</p>
      {:else}
        <form
          class="grid w-full max-w-3xl gap-4 pb-8"
          onsubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <!-- when: the event this rule binds -->
          <div class="grid gap-1.5">
            <label class={labelCls} for="rule-event">{t('herald.rules.event_subject')}</label>
            <select id="rule-event" class={inputCls} bind:value={eventSubject}>
              <option value="">{t('herald.rules.event_placeholder')}</option>
              {#each emits as e (e.subject)}
                <option value={e.subject}>
                  {#if e.label_key && censusLabels[e.label_key]}{censusLabels[e.label_key]} — {/if}{e.subject}
                </option>
              {/each}
            </select>
            {#if catalogsReady && emits.length === 0}
              <p class="text-muted-foreground text-xs">{t('herald.rules.event_census_empty')}</p>
            {/if}
          </div>

          <div class="grid gap-1.5">
            <label class={labelCls} for="rule-name">{t('herald.rules.name')}</label>
            <input id="rule-name" class={inputCls} bind:value={name} placeholder={t('herald.rules.name_placeholder')} />
          </div>

          <!-- what: template picker + preview -->
          <div class="grid grid-cols-2 gap-3">
            <div class="grid gap-1.5">
              <label class={labelCls} for="rule-template">{t('herald.rules.template_code')}</label>
              <select id="rule-template" class={inputCls} bind:value={templateCode}>
                <option value="">{t('herald.rules.template_placeholder')}</option>
                {#each templateCodes as code (code)}
                  <option value={code}>{code}</option>
                {/each}
              </select>
            </div>
            <div class="grid gap-1.5">
              <span class={labelCls}>{t('herald.rules.language_mode')}</span>
              <div class="flex items-center gap-4 h-9">
                <label class="flex items-center gap-1.5 text-sm">
                  <input type="radio" name="rule-langmode" value="fixed" bind:group={languageMode} />
                  {t('herald.rules.language_fixed')}
                </label>
                <label class="flex items-center gap-1.5 text-sm">
                  <input type="radio" name="rule-langmode" value="actor" bind:group={languageMode} />
                  {t('herald.rules.language_actor')}
                </label>
                <label class="flex items-center gap-1.5 text-sm">
                  <input type="radio" name="rule-langmode" value="event" bind:group={languageMode} />
                  {t('herald.rules.language_event')}
                </label>
              </div>
            </div>
          </div>

          {#if languageMode === 'fixed'}
            <div class="grid gap-1.5 max-w-xs">
              <label class={labelCls} for="rule-language">{t('herald.rules.language')}</label>
              {#if languagesForTemplate.length > 0}
                <select id="rule-language" class={inputCls} bind:value={language}>
                  {#each languagesForTemplate as lang (lang)}
                    <option value={lang}>{lang}</option>
                  {/each}
                </select>
              {:else}
                <input id="rule-language" class={inputCls} bind:value={language} placeholder="en-US" />
              {/if}
            </div>
          {/if}

          <!-- template preview -->
          {#if previewTemplate}
            <div class="rounded-md border border-input bg-muted/30 p-3 grid gap-1">
              <p class="text-xs font-medium text-muted-foreground">
                {t('herald.rules.preview_title')} — {previewTemplate.language_iso}
              </p>
              <p class="text-sm font-medium">{previewText.subject}</p>
              <p class="text-sm text-muted-foreground whitespace-pre-wrap">{previewText.body}</p>
            </div>
          {/if}

          <!-- who: recipients editor -->
          <div class="grid gap-1.5">
            <span class={labelCls}>{t('herald.rules.recipients')}</span>
            <p class="text-muted-foreground text-xs">{t('herald.rules.recipients_hint')}</p>
            {#each recipients as r, i (i)}
              <div class="flex items-center gap-2">
                <select class="border-input bg-background h-9 rounded-md border px-2 text-sm w-44" bind:value={r.mode}>
                  <option value="static">{t('herald.rules.recipient_static')}</option>
                  <option value="event">{t('herald.rules.recipient_event')}</option>
                </select>
                <input
                  class={inputCls}
                  bind:value={r.value}
                  placeholder={r.mode === 'static' ? 'name@example.com' : '$.entity.after.email'}
                />
                <button
                  type="button"
                  class="text-muted-foreground hover:text-destructive px-2 text-lg leading-none"
                  onclick={() => removeRecipient(i)}
                  aria-label={t('herald.rules.remove_row')}
                >×</button>
              </div>
            {/each}
            <div>
              <button
                type="button"
                class="border-input bg-background inline-flex h-8 items-center rounded-md border px-3 text-sm hover:bg-accent"
                onclick={addRecipient}
              >+ {t('herald.rules.add_recipient')}</button>
            </div>
          </div>

          <!-- with what data: variables mapper -->
          <div class="grid gap-1.5">
            <span class={labelCls}>{t('herald.rules.variables_map')}</span>
            <p class="text-muted-foreground text-xs">{t('herald.rules.variables_hint')}</p>
            {#each variables as v, i (i)}
              <div class="flex items-center gap-2">
                <input class="{inputCls} max-w-44" bind:value={v.key} placeholder="customer_name" />
                <select class="border-input bg-background h-9 rounded-md border px-2 text-sm w-36" bind:value={v.mode}>
                  <option value="event">{t('herald.rules.variable_event')}</option>
                  <option value="static">{t('herald.rules.variable_static')}</option>
                </select>
                <input
                  class={inputCls}
                  bind:value={v.value}
                  placeholder={v.mode === 'event' ? '$.entity.after.display_name' : t('herald.rules.variable_static_placeholder')}
                />
                <button
                  type="button"
                  class="text-muted-foreground hover:text-destructive px-2 text-lg leading-none"
                  onclick={() => removeVariable(i)}
                  aria-label={t('herald.rules.remove_row')}
                >×</button>
              </div>
            {/each}
            <div>
              <button
                type="button"
                class="border-input bg-background inline-flex h-8 items-center rounded-md border px-3 text-sm hover:bg-accent"
                onclick={addVariable}
              >+ {t('herald.rules.add_variable')}</button>
            </div>
          </div>

          <!-- advanced: narrowing filter -->
          <div class="grid gap-1.5">
            <button
              type="button"
              class="text-muted-foreground flex items-center gap-1 text-sm hover:text-foreground w-fit"
              onclick={() => (showAdvanced = !showAdvanced)}
            >
              <span class="inline-block transition-transform" class:rotate-90={showAdvanced}>›</span>
              {t('herald.rules.advanced_toggle')}
            </button>
            {#if showAdvanced}
              <label class={labelCls} for="rule-filter">{t('herald.rules.filter')}</label>
              <textarea
                id="rule-filter"
                class="border-input bg-background min-h-20 w-full rounded-md border px-3 py-2 font-mono text-xs"
                bind:value={filterJson}
                placeholder={'{"all":[{"field":"$.entity.after.perimeter","op":"eq","value":"public"}]}'}
              ></textarea>
              <p class="text-muted-foreground text-xs">{t('herald.rules.filter_hint')}</p>
            {/if}
          </div>

          {#if validationError}
            <p class="text-destructive text-xs">{t(validationError)}</p>
          {/if}
          <div class="flex justify-end gap-2">
            <a
              href="/system/herald/rules"
              class="border-input bg-background inline-flex h-9 items-center rounded-md border px-4 text-sm font-medium hover:bg-accent"
            >
              {t('herald.rules.cancel')}
            </a>
            <Button
              disabled={busy || !!validationError}
              onclick={() => void submit()}
            >{t('herald.rules.save')}</Button>
          </div>
        </form>
      {/if}
    </div>
  </div>
</div>
