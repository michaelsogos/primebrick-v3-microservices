<script lang="ts">
  /**
   * CredentialSecretSheet — `storage.credential_secret` remote sheet content
   * (module-owned): the display-once credential reveal (recovery-codes
   * pattern).
   *
   * Props contract: `ctx.sheet.props` IS the issuance/rotation response
   * verbatim — `{ uuid, access_key_id, secret_key, expires_at }` — passed
   * through the `result_sheet` action channel after a successful dispatch.
   * This sheet is the ONLY surface the secret ever renders on: once closed,
   * the secret is gone from every surface forever (writeMode:"only" — the
   * platform itself cannot read it back). Recovery is rotation, which lands
   * right back here with a fresh secret.
   *
   * Composition only — every component is existing `@primebrick/ui`
   * (vendor-plane enforced at chunk build); nothing is invented here.
   */
  import type { ModuleSheetHost } from '@primebrick/ui';
  import { SheetPanelLayout, SheetPanelFooter, Button, CopyButton } from '@primebrick/ui';
  import { KeyRound, TriangleAlert } from '@primebrick/ui/vendor/lucide';

  let { ctx }: { ctx: ModuleSheetHost } = $props();
  const t = (key: string, params?: Record<string, unknown>) => ctx.i18n.t(key, params);

  const access_key_id = $derived((ctx.sheet.props['access_key_id'] ?? '') as string);
  const secret_key = $derived((ctx.sheet.props['secret_key'] ?? '') as string);
  const expires_at = $derived((ctx.sheet.props['expires_at'] ?? null) as string | null);
  const expires_display = $derived(
    expires_at ? new Date(expires_at).toLocaleString(ctx.i18n.locale) : null,
  );
</script>

<SheetPanelLayout contentClass="p-4" onClose={ctx.sheet.close}>
  {#snippet icon()}
    <KeyRound class="size-4" />
  {/snippet}

  {#snippet title()}
    {t('storage.credential_secret.title')}
  {/snippet}

  <div class="flex flex-col gap-4" data-testid="storage-credential-secret-sheet">
    <p class="text-sm text-muted-foreground">
      {t('storage.credential_secret.intro')}
    </p>

    <!-- Access key id — the public half of the pair: visible on the list
         anytime, copied here for convenience beside the secret. -->
    <div class="flex flex-col gap-1">
      <span class="text-xs font-medium text-muted-foreground">
        {t('storage.credential_secret.access_key')}
      </span>
      <div class="flex items-center gap-2">
        <code class="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-2 py-1.5 font-mono text-xs" data-testid="credential-access-key">{access_key_id}</code>
        <CopyButton text={access_key_id} variant="outline" size="icon" class="size-8 shrink-0" />
      </div>
    </div>

    <!-- The secret — the one-time reveal itself. -->
    <div class="flex flex-col gap-1">
      <span class="text-xs font-medium text-muted-foreground">
        {t('storage.credential_secret.secret_key')}
      </span>
      <div class="flex items-center gap-2">
        <code class="min-w-0 flex-1 break-all rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 font-mono text-xs" data-testid="credential-secret-key">{secret_key}</code>
        <CopyButton text={secret_key} variant="outline" size="icon" class="size-8 shrink-0" />
      </div>
    </div>

    {#if expires_display}
      <p class="text-xs text-muted-foreground" data-testid="credential-expires-at">
        {t('storage.credential_secret.expires_at', { when: expires_display })}
      </p>
    {/if}

    <!-- The recovery-codes warning — the contract in one breath: copy now,
         never visible again, recovery is rotation. -->
    <div class="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3" data-testid="credential-secret-warning">
      <TriangleAlert class="mt-0.5 size-4 shrink-0 text-warning" />
      <p class="text-xs text-foreground">
        {t('storage.credential_secret.warning')}
      </p>
    </div>
  </div>

  {#snippet footer()}
    <SheetPanelFooter>
      {#snippet start()}
        <span></span>
      {/snippet}
      <Button size="sm" onclick={ctx.sheet.close} data-testid="credential-secret-close">
        {t('app.common.close')}
      </Button>
    </SheetPanelFooter>
  {/snippet}
</SheetPanelLayout>
