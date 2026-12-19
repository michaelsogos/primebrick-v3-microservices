/**
 * ai-pages chunk — `esm-mount` entry for the ai module's remote pages.
 *
 * Declared in `endpoints.nav.routes[]` (`/system/ai/console`,
 * `/system/ai/docs-index`, kind:"page" — see src/nav-declaration.ts),
 * resolved by the FE shells from the routes census and mounted via
 * RemotePageMount → mountPage(el, ctx). Dispatch rides `ctx.nav.route`
 * (job-handler precedent). The bare prefix is never a page — `/system/ai`
 * itself redirects to the default leaf.
 *
 * `bindRemoteCtx(ctx, { service: 'ai' })` wires the shared-UI bridges
 * (i18n/notify/service-api/sheet/step-up) so composables resolve the ai
 * service API (`/svc/ai/api/v1`) — including the ai-schema config entries —
 * instead of the host's.
 */
import { bindRemoteCtx, mountModuleContent, type ModulePageHost } from '@primebrick/ui';
import AiSettingsPage from './AiSettingsPage.svelte';
import DocsIndexPage from './DocsIndexPage.svelte';
import AgenticPage from './AgenticPage.svelte';
import type { Component } from 'svelte';

const PAGES: Record<string, Component<{ ctx: ModulePageHost }>> = {
	'/system/ai/console': AiSettingsPage,
	'/system/ai/docs-index': DocsIndexPage,
	'/system/ai/assistant': AgenticPage,
};

export function mountPage(el: HTMLElement, ctx: ModulePageHost) {
	bindRemoteCtx(ctx, { service: 'ai' });
	const Page = PAGES[ctx.nav.route];
	if (!Page) throw new Error(`ai-pages: unknown route "${ctx.nav.route}"`);
	return mountModuleContent(el, ctx, Page);
}
