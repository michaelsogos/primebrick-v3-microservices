/**
 * compliance-pages chunk — `esm-mount` entry for the bedivere module's
 * conformity surface.
 *
 * Declared in bedivere's `endpoints.nav.routes[]` (`/system/bedivere/conformity`
 * and the section routes, kind:"page" — see src/nav-declaration.ts), resolved
 * by the FE shells from the routes census and mounted via RemotePageMount →
 * mountPage(el, ctx).
 *
 * `bindRemoteCtx(ctx, { service: 'bedivere' })` wires the shared-UI bridges
 * (i18n/notify/service-api) so the page resolves the bedivere service API
 * (`/svc/bedivere/api/v1`) — the entity APIs the page composes live there.
 * Dispatch rides `ctx.nav.route` (herald/avalon precedent).
 *
 * The conformity-center slice-A layout (arch-conformity-center DESIGN TIC
 * DEFINITIVO 2027-01-01): the MASTER grid at the root route, the living
 * SECURITY section, and the DOCUMENTS section absorbing the slice-1 page's
 * archive function — the master is posture-driven (server aggregation),
 * the documents page composes the entity APIs as before.
 */
import { bindRemoteCtx, mountModuleContent, type ModulePageHost } from '@primebrick/ui';
import ConformityMasterPage from './ConformityMasterPage.svelte';
import ConformitySecurityPage from './ConformitySecurityPage.svelte';
import ConformityDocumentsPage from './ConformityDocumentsPage.svelte';
import ConformityIntegrityPage from './ConformityIntegrityPage.svelte';
import type { Component } from 'svelte';

const PAGES: Record<string, Component<{ ctx: ModulePageHost }>> = {
	'/system/bedivere/conformity': ConformityMasterPage,
	'/system/bedivere/conformity/security': ConformitySecurityPage,
	'/system/bedivere/conformity/documents': ConformityDocumentsPage,
	'/system/bedivere/conformity/integrity': ConformityIntegrityPage,
};

export function mountPage(el: HTMLElement, ctx: ModulePageHost) {
	bindRemoteCtx(ctx, { service: 'bedivere' });
	const Page = PAGES[ctx.nav.route];
	if (!Page) throw new Error(`compliance-pages: unknown route "${ctx.nav.route}"`);
	return mountModuleContent(el, ctx, Page);
}
