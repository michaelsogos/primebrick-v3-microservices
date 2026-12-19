<script lang="ts">
	/**
	 * AgenticPage — /system/nimue/assistant, module-owned (ai) remote page.
	 *
	 * L0 skeleton of the full-page agentic conversation system (Part AE of
	 * the cerebellum plan): ONE page, two layout states.
	 *
	 *   conversation — sessions list inline left + chat dominant right
	 *   lavagna      — canvas dominant center + chat compressed right,
	 *                  sessions fully hidden; a FAB opens them as a
	 *                  temporary overlay (AE-D4)
	 *
	 * The flip is driven by the layout machine (pure logic, unit-tested);
	 * in L0 a manual toolbar CTA exercises it — in L3 the agent stream
	 * (`data-render` message part) drives it. Each mode keeps its own
	 * user-resizable split, persisted in localStorage. Real databound
	 * sessions/chat arrive in L1/L2; the panes below are honest skeletons.
	 */
	import { getT, Button, SplitPaneView, cn } from '@primebrick/ui';
	import { Conversation, AiMessage, AiResponse, PromptInput, AiTool, AiConfirmation } from '@primebrick/ui';
	import type { ModulePageHost } from '@primebrick/ui';
	import type { PaneSpec } from '@primebrick/ui';
	import { LayoutDashboard, MessagesSquare, PanelLeftOpen, X } from '@primebrick/ui/vendor/lucide';
	import { useAgenticLayout } from './use-agentic-layout.svelte.js';
	import { useAgenticWire, type WireClientTool } from './use-agentic-wire.svelte.js';
	import { mcp_tools_from_catalog, unwrap_mcp_result, type McpCatalogEntry } from './agentic-wire.js';
	import { extJsonParse, extJsonStringify } from '@primebrick/core';

	// L0: ctx is the page contract — host interaction lands with real
	// databound conversations in L2.
	let { ctx }: { ctx: ModulePageHost } = $props();

	const t = getT();
	const layout = useAgenticLayout();

	// The page's client tools (L1.c): declared on every wire POST, executed
	// locally ONLY after the user's explicit confirmation — the assistant
	// never acts alone. open_canvas is the idempotent canvas opening.
	const chat = useAgenticWire({
		tools: [
			{
				name: 'open_canvas',
				description:
					'Open the canvas (lavagna) beside the conversation — the visual workspace where the assistant builds tables, forms and previews. Use when the user asks to see, open or work on the canvas.',
				input_schema: { type: 'object', properties: {}, additionalProperties: false },
				execute: () => {
					layout.open_lavagna();
					return { opened: true };
				},
			},
		],
	});

	// The platform's real tool catalog (brain-tools-entities slice): the
	// read-only discovery/query tools of the generic MCP surface reach the
	// brain through the SAME endpoints the server placement uses — RBAC is
	// enforced inside the shared handlers, the brain placement changes
	// nothing about who may read what. Writes and service management stay
	// out of the allowlist until their own slice ratifies them; search_docs
	// requires a pre-computed embedding the browser cannot produce yet.
	// Registration is asynchronous by design: the page never blocks its
	// boot on the catalog fetch, the constraint schema is rebuilt per turn.
	const MCP_READ_ALLOWLIST = ['list_available_entities', 'get_entity_meta', 'list_entities', 'get_entity'];

	function mcp_executor(tool_name: string): (args: unknown) => Promise<unknown> {
		return async (args: unknown) => {
			try {
				const res = await fetch('/api/v1/system/mcp/call', {
					method: 'POST',
					credentials: 'include',
					headers: { 'Content-Type': 'application/json' },
					body: extJsonStringify({ tool: tool_name, args: (args ?? {}) as Record<string, unknown> }),
				});
				if (!res.ok) return { error: `http-${res.status}` };
				return unwrap_mcp_result(extJsonParse(await res.text()));
			} catch (e) {
				return { error: e instanceof Error ? e.message : 'tool call failed' };
			}
		};
	}

	void (async () => {
		try {
			const res = await fetch('/api/v1/system/mcp/tools', { credentials: 'include' });
			if (!res.ok) return;
			const payload = extJsonParse(await res.text()) as { tools?: McpCatalogEntry[] };
			const curated = mcp_tools_from_catalog(payload.tools ?? [], MCP_READ_ALLOWLIST);
			const tools: WireClientTool[] = curated.map((t) => ({
				name: t.name,
				description: t.description,
				input_schema: t.input_schema,
				read_only: t.read_only,
				execute: mcp_executor(t.name),
			}));
			chat.register_client_tools(tools);
		} catch {
			// The catalog failing to load degrades the brain to its page-owned
			// tools — never a dead surface: conversation and open_canvas keep
			// working exactly as before. The degradation is visible in what the
			// assistant cannot do, the honest failure surface of a missing capability.
		}
	})();

	// The composer draft is bound only to drive the submit-disabled state;
	// the submission text itself travels in the PromptInput message payload.
	let composer_draft = $state('');

	function handle_submit(message: { text: string }) {
		chat.send(message.text);
	}

	// Drag state is transient-local while the pointer moves; the machine (and
	// storage) commits once at drag end. Initialized from the machine — the
	// machine is the source of truth at rest.
	let conversationSizes = $state<number[]>([...layout.state.conversationSizes]);
	let lavagnaSizes = $state<number[]>([...layout.state.lavagnaSizes]);

	// Pane clamps: sessions stays a sidebar, chat never disappears; the canvas
	// dominates in lavagna mode but the narrating chat keeps a readable minimum.
	const CONVERSATION_SPECS: PaneSpec[] = [
		{ min: 12, max: 45 },
		{ min: 40, max: 88 },
	];
	const LAVAGNA_SPECS: PaneSpec[] = [
		{ min: 40, max: 85 },
		{ min: 15, max: 45 },
	];

	const mode = $derived(layout.state.mode);
	const overlayOpen = $derived(layout.state.sessionsOverlayOpen);

	function flip() {
		layout.flip();
		// Re-seed transient drag state from the machine after the flip — the
		// machine may have restored persisted splits.
		conversationSizes = [...layout.state.conversationSizes];
		lavagnaSizes = [...layout.state.lavagnaSizes];
	}
</script>

<div class="flex h-full min-h-0 flex-col" data-testid="agentic-page" data-mode={mode}>
	<!-- slim toolbar: the manual flip CTA. In L3 the stream flips too — this
	     control remains as the user's explicit escape hatch both ways. -->
	<div class="flex shrink-0 items-center justify-end gap-2 border-b border-border px-3 py-1.5">
		<Button variant="ghost" size="sm" onclick={flip} data-testid="agentic-flip">
			{#if mode === 'conversation'}
				<LayoutDashboard class="size-4" />
				{$t('nimue.assistant.lavagna.open')}
			{:else}
				<MessagesSquare class="size-4" />
				{$t('nimue.assistant.lavagna.close')}
			{/if}
		</Button>
	</div>

	<div class="relative min-h-0 flex-1">
		{#if mode === 'conversation'}
			<SplitPaneView
				bind:sizes={conversationSizes}
				specs={CONVERSATION_SPECS}
				panes={[sessionsPane, chatPane]}
				oncommit={(sizes) => layout.commit_conversation_sizes(sizes)}
			/>
		{:else}
			<SplitPaneView
				bind:sizes={lavagnaSizes}
				specs={LAVAGNA_SPECS}
				panes={[lavagnaPane, chatPane]}
				oncommit={(sizes) => layout.commit_lavagna_sizes(sizes)}
			/>

			<!-- FAB: the only way back to the sessions list while the canvas owns
			     the layout (AE-D4 — sessions totally hidden in lavagna mode). -->
			<button
				type="button"
				class="absolute flex size-10 items-center justify-center rounded-full border border-border bg-card text-card-foreground shadow-md transition-colors hover:bg-accent"
				style:bottom="1rem"
				style:left="1rem"
				style:z-index="20"
				aria-label={$t('nimue.assistant.sessions.show')}
				data-testid="agentic-sessions-fab"
				onclick={() => layout.open_overlay()}
			>
				<PanelLeftOpen class="size-4" />
			</button>

			{#if overlayOpen}
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -- backdrop dismissal is pointer-only by design: the overlay closes on pointer tap alone, there is no keyboard-focusable element to hang key events on -->
				<div
					class="absolute inset-0 bg-black/20 backdrop-blur-[1px]"
					style:z-index="30"
					data-testid="agentic-sessions-backdrop"
					onclick={() => layout.close_overlay()}
				></div>
				<div
					class={cn(
						'absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col',
						'border-r border-border bg-card shadow-xl',
					)}
					style:z-index="40"
					data-testid="agentic-sessions-overlay"
				>
					<div class="flex shrink-0 items-center justify-between border-b border-border px-3 py-2">
						<span class="text-sm font-medium">{$t('nimue.assistant.sessions.title')}</span>
						<button
							type="button"
							class="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
							aria-label={$t('nimue.assistant.sessions.show')}
							data-testid="agentic-sessions-overlay-close"
							onclick={() => layout.close_overlay()}
						>
							<X class="size-4" />
						</button>
					</div>
					{@render sessionsBody()}
				</div>
			{/if}
		{/if}
	</div>
</div>

{#snippet sessionsPane()}
	<div class="flex h-full flex-col border-r border-border bg-card/40" data-testid="agentic-sessions-pane">
		<div class="shrink-0 border-b border-border px-3 py-2">
			<span class="text-sm font-medium">{$t('nimue.assistant.sessions.title')}</span>
		</div>
		{@render sessionsBody()}
	</div>
{/snippet}

{#snippet sessionsBody()}
	<!-- The durable memory (L1.d): conversations persist server-side before
	     the brain is consulted — this list IS that truth, never a local cache. -->
	<div class="flex min-h-0 flex-1 flex-col">
		<div class="shrink-0 border-b border-border p-2">
			<button
				type="button"
				class="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
				data-testid="agentic-session-new"
				onclick={() => chat.new_conversation()}
			>
				{$t('nimue.assistant.sessions.new')}
			</button>
		</div>
		{#if chat.conversations.length === 0}
			<div class="flex min-h-0 flex-1 items-center justify-center p-4">
				<p class="text-center text-sm text-muted-foreground">{$t('nimue.assistant.sessions.empty')}</p>
			</div>
		{:else}
			<div class="min-h-0 flex-1 overflow-y-auto p-1.5">
				{#each chat.conversations as conv (conv.uuid)}
					<button
						type="button"
						class="mb-0.5 w-full rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent {conv.uuid === chat.current_conversation_uuid
							? 'bg-accent font-medium text-foreground'
							: 'text-muted-foreground'}"
						data-testid="agentic-session-row"
						data-conversation-uuid={conv.uuid}
						onclick={() => chat.open_conversation(conv.uuid)}
					>
						<span class="line-clamp-2 break-words">{conv.title}</span>
					</button>
				{/each}
			</div>
		{/if}
	</div>
{/snippet}

{#snippet chatPane()}
	<div class="flex h-full flex-col bg-background" data-testid="agentic-chat-pane">
		<Conversation.Root class="min-h-0 flex-1">
			<Conversation.Content class="gap-6 p-4">
				{#if chat.messages.length === 0}
					<Conversation.EmptyState
						title={$t('nimue.assistant.chat.empty.title')}
						description={$t('nimue.assistant.chat.empty')}
						data-testid="agentic-chat-empty"
					>
						{#snippet icon()}
							<MessagesSquare class="size-8" />
						{/snippet}
					</Conversation.EmptyState>
				{:else}
					{#each chat.messages as msg, mi (msg.id)}
						<AiMessage.Root
							from={msg.role}
							data-testid="agentic-chat-message"
							data-streaming={chat.status === 'streaming' && mi === chat.messages.length - 1 && msg.role === 'assistant' ? 'true' : undefined}
						>
							<AiMessage.Content>
								{#if msg.role === 'assistant'}
									{#if msg.tool_parts && msg.tool_parts.length > 0}
										{#each msg.tool_parts as part, pi (pi)}
											<div data-testid="agentic-chat-tool" data-tool={part.tool} data-state={part.state}>
												<AiTool.Root>
													<AiTool.Header
														type={part.tool}
														state={part.state === 'result' ? 'output-available' : part.state === 'pending' ? 'input-streaming' : 'input-available'}
													/>
													<AiTool.Content>
														<AiTool.Input input={part.args} />
														{#if part.state === 'result'}
															<AiTool.Output output={part.result} />
														{/if}
													</AiTool.Content>
												</AiTool.Root>
											</div>
										{/each}
									{/if}
									{#if msg.text.length > 0}
										<AiResponse.Response content={msg.text} />
									{/if}
								{:else}
									<span class="whitespace-pre-wrap">{msg.text}</span>
								{/if}
							</AiMessage.Content>
						</AiMessage.Root>
					{/each}

					<!-- In-chat confirmation (L1.c — the ratified placement): the
					     assistant's tool request NEVER executes itself — the user
					     decides here, inside the conversation flow. -->
					{#if chat.pending_confirmation}
						<div data-testid="agentic-chat-confirmation">
							<AiConfirmation.Root
								approval={{ id: chat.pending_confirmation.tool_call_id }}
								state="approval-requested"
							>
								<AiConfirmation.Title>
									{$t('nimue.assistant.chat.confirm.title')}
								</AiConfirmation.Title>
								<AiConfirmation.Request>
									{$t(`nimue.assistant.chat.confirm.tool.${chat.pending_confirmation.tool}`)}
								</AiConfirmation.Request>
								<AiConfirmation.Actions>
									<AiConfirmation.Action variant="outline" onclick={() => chat.dismiss()} data-testid="agentic-chat-confirm-decline">
										{$t('nimue.assistant.chat.confirm.decline')}
									</AiConfirmation.Action>
									<AiConfirmation.Action onclick={() => chat.confirm()} data-testid="agentic-chat-confirm-approve">
										{$t('nimue.assistant.chat.confirm.approve')}
									</AiConfirmation.Action>
								</AiConfirmation.Actions>
							</AiConfirmation.Root>
						</div>
					{/if}
				{/if}
			</Conversation.Content>
			<Conversation.ScrollButton />
		</Conversation.Root>

		<!-- Brain surface (L1-brain): in browser placement the brain's own
		     state is honestly visible — the multi-GB first download would be
		     a silent hang without it, and a load failure must surface its
		     physical cause (VRAM exhaustion is the only honest exclusion).
		     Server placement renders nothing here: no brain is involved. -->
		{#if chat.brain_state !== 'server'}
			<div
				class="mx-3 mb-2 flex shrink-0 items-center gap-3 rounded-lg border border-border bg-card/60 px-3 py-2"
				data-testid="agentic-brain-status"
				data-state={chat.brain_state}
				data-model={chat.brain_model_id ?? undefined}
			>
				{#if chat.brain_state === 'ready'}
					<p class="text-xs text-muted-foreground">
						{$t('nimue.assistant.brain.ready')}
						<!-- Transparency is the contract: the user reads which brain
						     answers — the configured model verbatim, never a marketing
						     rename. Model names are data, not copy: no i18n key. -->
						{#if chat.brain_model_id}
							<span class="text-muted-foreground/70"> — {chat.brain_model_id.split('/').pop()}</span>
						{/if}
					</p>
				{:else if chat.brain_state === 'error'}
					<div class="min-w-0 flex-1">
						<p class="text-sm font-medium text-destructive">{$t('nimue.assistant.brain.error.title')}</p>
						{#if chat.brain_error}
							<p class="mt-0.5 font-mono text-[11px] text-muted-foreground/70">{chat.brain_error}</p>
						{/if}
					</div>
					<Button variant="outline" size="sm" class="shrink-0" onclick={() => chat.retry_brain()} data-testid="agentic-brain-retry">
						{$t('nimue.assistant.brain.error.retry')}
					</Button>
				{:else}
					<div class="min-w-0 flex-1" data-testid="agentic-brain-progress">
						<p class="text-xs text-muted-foreground">
							{$t('nimue.assistant.brain.loading')}
							{#if chat.brain_progress?.total_files}
								— {chat.brain_progress.completed_files ?? 0}/{chat.brain_progress.total_files}
							{/if}
						</p>
						{#if chat.brain_progress?.progress !== undefined}
							<div class="mt-1 h-1 w-full overflow-hidden rounded-full bg-muted">
								<div class="h-full bg-primary transition-all" style="width: {Math.round(chat.brain_progress.progress)}%"></div>
							</div>
						{/if}
					</div>
				{/if}
			</div>
		{/if}

		<!-- Wire failure surface (L1.b): the brain unreachable or the stream
		     dying surfaces here truthfully, with retry — never silence, never
		     a spinner that outlives the failure. The wire detail rides along
		     in small print: it is the truth operators need, never the copy. -->
		{#if chat.status === 'error'}
			<div
				class="mx-3 mb-2 flex shrink-0 items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5"
				data-testid="agentic-chat-error"
				role="alert"
			>
				<div class="min-w-0 flex-1">
					<p class="text-sm font-medium text-destructive">{$t('nimue.assistant.chat.error.title')}</p>
					<p class="mt-0.5 text-xs text-muted-foreground">{$t('nimue.assistant.chat.error.hint')}</p>
					{#if chat.wire_error}
						<p class="mt-1 font-mono text-[11px] text-muted-foreground/70">{chat.wire_error}</p>
					{/if}
				</div>
				{#if chat.can_retry}
					<Button variant="outline" size="sm" class="shrink-0" onclick={() => chat.retry()} data-testid="agentic-chat-retry">
						{$t('nimue.assistant.chat.error.retry')}
					</Button>
				{/if}
			</div>
		{/if}

		<div class="shrink-0 p-3">
			<PromptInput.Root clearOnSubmit onSubmit={handle_submit} data-testid="agentic-chat-composer">
				<PromptInput.Body>
					<PromptInput.Textarea
						bind:value={composer_draft}
						placeholder={$t('nimue.assistant.chat.composer.placeholder')}
						disabled={chat.busy || chat.brain_gated}
					/>
				</PromptInput.Body>
				<PromptInput.Toolbar>
					<PromptInput.Tools></PromptInput.Tools>
					<PromptInput.Submit disabled={!composer_draft.trim()} status={chat.status} />
				</PromptInput.Toolbar>
			</PromptInput.Root>
		</div>
	</div>
{/snippet}

{#snippet lavagnaPane()}
	<div class="flex h-full flex-col bg-muted/20" data-testid="agentic-lavagna-pane">
		<div class="flex min-h-0 flex-1 items-center justify-center p-6">
			<p class="max-w-md text-center text-sm text-muted-foreground">{$t('nimue.assistant.lavagna.empty')}</p>
		</div>
	</div>
{/snippet}
