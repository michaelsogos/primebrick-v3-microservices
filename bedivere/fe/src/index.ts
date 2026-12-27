/**
 * compliance-pages chunk — `esm-mount` entry for the bedivere module's
 * conformity surface.
 *
 * Declared in bedivere's `endpoints.nav.routes[]` (`/system/bedivere/conformity`,
 * kind:"page" — see src/nav-declaration.ts), resolved by the FE shells from
 * the routes census and mounted via RemotePageMount → mountPage(el, ctx).
 *
 * `bindRemoteCtx(ctx, { service: 'bedivere' })` wires the shared-UI bridges
 * (i18n/notify/service-api) so the page resolves the bedivere service API
 * (`/svc/bedivere/api/v1`) — the entity APIs the page composes live there.
 * Dispatch rides `ctx.nav.route` (herald/avalon precedent).
 */
import { bindRemoteCtx, mountModuleContent, type ModulePageHost } from '@primebrick/ui';
import ConformityPage from './ConformityPage.svelte';
import type { Component } from 'svelte';

const PAGES: Record<string, Component<{ ctx: ModulePageHost }>> = {
	'/system/bedivere/conformity': ConformityPage,
};

export function mountPage(el: HTMLElement, ctx: ModulePageHost) {
	bindRemoteCtx(ctx, { service: 'bedivere' });
	const Page = PAGES[ctx.nav.route];
	if (!Page) throw new Error(`compliance-pages: unknown route "${ctx.nav.route}"`);
	return mountModuleContent(el, ctx, Page);
}
