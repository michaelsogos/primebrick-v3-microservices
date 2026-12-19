/**
 * vault-pages chunk — `esm-mount` entry for the vault module's remote pages.
 *
 * Declared in `endpoints.nav.routes[]` (`/vault`, kind:"page" — see
 * src/nav-declaration.ts), resolved by the FE shells from the routes census
 * and mounted via RemotePageMount → mountPage(el, ctx).
 *
 * `bindRemoteCtx(ctx, { service: 'vault' })` wires the shared-UI bridges
 * (i18n/notify/service-api) so the page resolves the vault service API
 * (`/svc/vault/api/v1`) instead of the host's.
 */
import { bindRemoteCtx, mountModuleContent, type ModulePageHost } from '@primebrick/ui';
import VaultPage from './VaultPage.svelte';
import type { Component } from 'svelte';

const PAGES: Record<string, Component<{ ctx: ModulePageHost }>> = {
	'/vault/personal': VaultPage,
};

export function mountPage(el: HTMLElement, ctx: ModulePageHost) {
	bindRemoteCtx(ctx, { service: 'vault' });
	const Page = PAGES[ctx.nav.route];
	if (!Page) throw new Error(`vault-pages: unknown route "${ctx.nav.route}"`);
	return mountModuleContent(el, ctx, Page);
}
