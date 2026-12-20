/**
 * vault-pages chunk — `esm-mount` entry for the zero-knowledge USER vault
 * remote pages (feature-user-vault-zeroknowledge lane, migration 2026-12-19:
 * the brick is dead, avalon serves the product inside its own module).
 *
 * Declared in avalon's `endpoints.nav.routes[]` (`/avalon/vault/personal`,
 * kind:"page" — see src/nav-declaration.ts), resolved by the FE shells from
 * the routes census and mounted via RemotePageMount → mountPage(el, ctx).
 *
 * `bindRemoteCtx(ctx, { service: 'avalon' })` wires the shared-UI bridges
 * (i18n/notify/service-api) so the page resolves the avalon service API
 * (`/svc/avalon/api/v1`) — the vault_* actions live there since the migration.
 */
import { bindRemoteCtx, mountModuleContent, type ModulePageHost } from '@primebrick/ui';
import VaultPage from './VaultPage.svelte';
import type { Component } from 'svelte';

const PAGES: Record<string, Component<{ ctx: ModulePageHost }>> = {
	'/avalon/vault/personal': VaultPage,
};

export function mountPage(el: HTMLElement, ctx: ModulePageHost) {
	bindRemoteCtx(ctx, { service: 'avalon' });
	const Page = PAGES[ctx.nav.route];
	if (!Page) throw new Error(`vault-pages: unknown route "${ctx.nav.route}"`);
	return mountModuleContent(el, ctx, Page);
}
