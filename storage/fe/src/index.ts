/**
 * storage-sheets chunk — `esm-mount` entry for the storage module's remote
 * sheets.
 *
 * Sheets are declared in `endpoints.nav.sheets[]` (`storage.<name>` keys —
 * see src/nav-declaration.ts), resolved globally by the host's sheet
 * engine, and mounted at runtime inside the host-owned chrome. The host
 * owns the engine; this chunk owns the storage-domain content — a
 * composition of existing `@primebrick/ui` components only (the vendor
 * plane rejects anything else at build time).
 *
 * First panel: `storage.credential_secret` — the display-once credential
 * reveal (recovery-codes pattern). Mounted after a successful issuance or
 * rotation through the `result_sheet` action channel: the op's response
 * (uuid/access_key_id/secret_key/expires_at) arrives verbatim in
 * `ctx.sheet.props` — the ONLY surface the secret ever renders on.
 */
import { bindRemoteCtx, mountModuleContent, type ModuleSheetHost } from '@primebrick/ui';
import CredentialSecretSheet from './CredentialSecretSheet.svelte';
import type { Component } from 'svelte';

const PANELS: Record<string, Component<{ ctx: ModuleSheetHost }>> = {
	'storage.credential_secret': CredentialSecretSheet,
};

export function mountSheet(el: HTMLElement, ctx: ModuleSheetHost) {
	bindRemoteCtx(ctx, { service: 'storage' });
	const Panel = PANELS[ctx.sheet.key];
	if (!Panel) throw new Error(`storage-sheets: unknown sheet key "${ctx.sheet.key}"`);
	return mountModuleContent(el, ctx, Panel);
}
