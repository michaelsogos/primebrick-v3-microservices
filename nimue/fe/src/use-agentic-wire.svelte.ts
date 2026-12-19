/**
 * use-agentic-wire — the wire-connected chat composable (L1.b + L1.c + L1.d).
 *
 * Thin reactive shell over two pure modules:
 *   - agentic-chat.ts   — the transcript list logic (user bubbles)
 *   - agentic-wire.ts   — SSE frame parsing + stream-dialect reduction
 *
 * Wire contract (invariant per the cerebellum plan): POST /api/v1/ai/chat,
 * one-shot SSE stream. The round trip:
 *   1. the user bubble renders immediately (optimistic — the server
 *      persists the same row before the brain is even consulted);
 *   2. X-Conversation-UUID on the response carries continuity — subsequent
 *      sends ride the same conversation;
 *   3. text-delta events accumulate into the streaming assistant bubble;
 *   4. finish closes it; error surfaces the wire truth honestly with a
 *      retry affordance — never silence, never an infinite spinner.
 *
 * The tool era (L1.c) — the caller-driven loop of the wire contract:
 *   - the page declares its client tools (name/description/input_schema +
 *      a local execute) — they ride every POST body;
 *   - client-tool-call events surface as PENDING tool parts — the action
 *      never executes itself: the user confirms or declines, always;
 *   - confirm executes locally, declines feed {declined: true}; either way
 *      the loop resubmits with tool_results + the AI-SDK-shaped transcript
 *      tail — exactly the reference-shell semantics, never invented here;
 *   - a loop budget caps chained continuations — the drain can never
 *      run away by construction.
 *
 * Durable memory (L1.d) — the server owns the transcript (plan line 905):
 *   - every turn persists server-side before the brain is consulted, so
 *      the conversation survives the reload by construction;
 *   - open_conversation rebuilds BOTH consumers from the same persisted
 *      rows: the render transcript (bubbles + tool parts) and the
 *      model-facing history (the shell's toLlmHistory semantics — tool
 *      rows become tool-result entries, assistant rows carry text +
 *      tool-call parts);
 *   - the wire history NEVER carries the in-flight user message: the
 *      server pushes it onto the model input itself (composite-route
 *      contract), so the caller-owned history is prior turns only —
 *      sending it twice is the duplication defect corrected in L1.d.
 */
import { extJsonParse, extJsonStringify } from '@primebrick/core';
import { getServiceApi, createBrainClient, fetchAiConfigEntries, type BrainClient, type BrainChatMessage, type BrainProgress } from '@primebrick/ui';
import {
	create_chat_state,
	append_user_message,
	type ChatMessage,
	type ChatState,
} from './agentic-chat.js';
import {
	create_sse_parser,
	create_stream_state,
	reduce_wire_event,
	build_brain_system_prompt,
	build_brain_constraint_schema,
	brain_render_tool_entry,
	type WireToolPart,
} from './agentic-wire.js';

export type ComposerStatus = 'ready' | 'submitted' | 'streaming' | 'error';

const WIRE_URL = '/svc/ai/api/v1/actions/ai_chat';
// The conversations/messages surface is the canonical entity CRUD —
// `/api/v1/entities/ai_conversation|ai_message/list` on the 'nimue' service-api
// slot (bound to /svc/ai by the host). The bespoke /api/v1/ai/conversations
// routes were retired by batch D1 (ownership-scoped canonical entities).

/** Hard cap on chained tool-loop continuations in one turn — the drain can
 *  never run away by construction (the shell reference uses the same class
 *  of budget). */
const MAX_LOOP_STEPS = 8;

/** The active conversation survives the reload — continuity of memory
 *  is the durability contract made visible: what the user was reading
 *  when the page went away is what they find when it comes back. */
const ACTIVE_CONVERSATION_KEY = 'primebrick.agentic.active-conversation';

/** A client tool the page owns: the wire declaration rides the POST body,
 *  the execute runs locally after the user's explicit confirmation —
 *  UNLESS the tool is read-only: the platform classifies reads as safe
 *  exactly "so loop drivers can auto-execute safe calls" (be-v3
 *  generic-tools.ts verbatim). A read-only call executes the moment the
 *  brain commits to it — never invisibly: the tool part renders in the
 *  transcript with its outcome, always. */
export interface WireClientTool {
	name: string;
	description: string;
	input_schema: Record<string, unknown>;
	execute: (args: unknown) => unknown | Promise<unknown>;
	/** Reads auto-execute without confirmation; mutations NEVER do —
	 *  absent means gated, the safe default. */
	read_only?: boolean;
}

/** The decision object the chrome renders — one pending client call. */
export interface PendingConfirmation {
	tool_call_id: string;
	tool: string;
	args: unknown;
}

/** The sessions-panel row — what the server persists about a conversation. */
export interface ConversationSummary {
	uuid: string;
	title: string | null;
	last_seen_at?: string;
}

/** The persisted wire truth of one message row (snake wire shape). */
interface PersistedMessage {
	uuid?: string;
	role: 'user' | 'assistant' | 'tool';
	content: {
		text?: string;
		tool_calls?: Record<string, unknown>[];
		tool_results?: Record<string, unknown>[];
		tool_call_id?: string;
		tool_name?: string;
		output?: unknown;
	};
}

/**
 * Persisted rows → model-facing history — the shell's toLlmHistory
 * semantics copied verbatim in shape: tool rows become tool-result
 * entries; assistant rows carry text plus tool-call parts; user rows are
 * plain text. The brain cannot distinguish a reloaded conversation from
 * a live one — that is the point of durability.
 */
function rows_to_history(rows: PersistedMessage[]): Record<string, unknown>[] {
	const out: Record<string, unknown>[] = [];
	for (const m of rows) {
		if (m.role === 'tool') {
			out.push({
				role: 'tool',
				content: [{
					type: 'tool-result',
					toolCallId: m.content.tool_call_id,
					toolName: m.content.tool_name,
					output: { type: 'json', value: m.content.output ?? null },
				}],
			});
			continue;
		}
		if (m.role === 'assistant') {
			const parts: Record<string, unknown>[] = [];
			if (m.content.text) parts.push({ type: 'text', text: m.content.text });
			for (const tc of m.content.tool_calls ?? []) {
				parts.push({
					type: 'tool-call',
					toolCallId: tc.toolCallId ?? tc.tool_call_id,
					toolName: tc.toolName ?? tc.tool_name,
					input: tc.input ?? tc.args,
				});
			}
			if (parts.length > 0) out.push({ role: 'assistant', content: parts });
			// Server-executed results embedded in the assistant row travel too.
			for (const tr of m.content.tool_results ?? []) {
				out.push({
					role: 'tool',
					content: [{
						type: 'tool-result',
						toolCallId: tr.toolCallId ?? tr.tool_call_id,
						toolName: tr.toolName ?? tr.tool_name,
						output: { type: 'json', value: tr.output ?? tr.value ?? null },
					}],
				});
			}
			continue;
		}
		if (typeof m.content.text === 'string') {
			out.push({ role: 'user', content: m.content.text });
		}
	}
	return out;
}

/**
 * Persisted rows → render transcript — user rows become user bubbles;
 * assistant rows become assistant bubbles carrying the reconstructed tool
 * parts; tool rows fold into their matching part as the resolution truth.
 * Reconstruction is honest about its limit: the kind (client/server) is
 * not persisted — a resolved part is rendered resolved, an unanswered one
 * renders pending as the record of a decision never taken.
 */
function rows_to_transcript(rows: PersistedMessage[]): ChatMessage[] {
	const tool_rows = new Map<string, unknown>();
	for (const m of rows) {
		if (m.role === 'tool' && typeof m.content.tool_call_id === 'string') {
			tool_rows.set(m.content.tool_call_id, m.content.output);
		}
	}
	const out: ChatMessage[] = [];
	let counter = 0;
	for (const m of rows) {
		if (m.role === 'user') {
			if (typeof m.content.text === 'string') {
				out.push({ id: `r${++counter}`, role: 'user', text: m.content.text });
			}
			continue;
		}
		if (m.role === 'assistant') {
			const parts: WireToolPart[] = [];
			for (const tc of m.content.tool_calls ?? []) {
				const call_id = (tc.toolCallId ?? tc.tool_call_id) as string | undefined;
				const tool_name = (tc.toolName ?? tc.tool_name) as string | undefined;
				if (!tool_name) continue;
				const resolved = typeof call_id === 'string' && tool_rows.has(call_id);
				parts.push({
					kind: 'server',
					tool: tool_name,
					args: tc.input ?? tc.args,
					state: resolved ? 'result' : 'called',
					result: resolved ? tool_rows.get(call_id as string) : undefined,
					tool_call_id: call_id,
				});
			}
			const text = typeof m.content.text === 'string' ? m.content.text : '';
			if (text.length > 0 || parts.length > 0) {
				out.push({ id: `r${++counter}`, role: 'assistant', text, tool_parts: parts.length > 0 ? parts : undefined });
			}
		}
		// tool rows are folded into parts — never standalone bubbles
	}
	return out;
}

/**
 * Browser-brain placement (L1-brain) — capability-resolved, never gated.
 *
 * The doctrine is physical honesty: when the browser has WebGPU the brain
 * is LOCAL — a transformers.js worker loaded through the module-assets
 * surface, inference on the user's own GPU, the server never in the loop.
 * When WebGPU is physically absent the page rides the server wire — the
 * only fallback that exists, and a physical fact rather than a policy.
 * No VRAM pre-gate, no power-score exclusion: the load attempt IS the
 * probe, and if the model does not fit the failure surfaces its physical
 * cause. The measured speed is shown, never a verdict.
 *
 * The wire contract differences, honestly owned:
 *   - completion comes from the local worker, not the SSE stream — but the
 *     streaming bubble renders through the SAME machinery, token by token;
 *   - durability cannot stay implicit in the chat wire — the completed turn
 *     is persisted atomically through POST /api/v1/actions/ai_chat_turn,
 *     same coupled rows, same ownership scope;
 *   - tools ride the mechanical constraint (L1-brain-tools): the brain
 *      DECIDES calls under the bench-proven schema, the user consents
 *      through the same confirmation machine as the server placement,
 *      results re-enter the loop as the promised envelope — the action
 *      never self-executes, in either placement.
 */

export type BrainState = 'probing' | 'loading' | 'ready' | 'error' | 'server';

/** The module-assets URL of the self-contained worker bundle — same-origin,
 *  served by the ai service itself, cached by the browser across visits. */
const BRAIN_WORKER_URL = '/svc/ai/api/v1/module-assets/ai-brain-worker.js';

interface BrainModelConfig {
	model_id: string;
	dtype: string;
	execution_config?: {
		kv_cache_reuse?: boolean;
		ort_session_options?: Record<string, unknown>;
		ort_num_threads?: number;
	} | null;
	temperature?: number | null;
	top_p?: number | null;
	max_tokens?: number | null;
	repetition_penalty?: number | null;
}

/** Parse the `ai_assistant_model` config value — `model_id#dtype` syntax,
 *  the registry row's dtype as fallback when the fragment is absent. */
function parse_assistant_model_ref(raw: string): { model_id: string; dtype: string | null } {
	const hash = raw.indexOf('#');
	if (hash < 0) return { model_id: raw, dtype: null };
	return { model_id: raw.slice(0, hash), dtype: raw.slice(hash + 1) || null };
}

export function useAgenticWire(options?: { tools?: WireClientTool[] }) {
	// Reactive catalog: the MCP tool declarations arrive asynchronously
	// (the platform catalog rides a fetch at page boot) — registration
	// after construction is the contract, and reads always happen per-turn
	// inside the loop functions, never snapshotted at boot.
	const client_tools = $state<WireClientTool[]>([...(options?.tools ?? [])]);
	const state: ChatState = $state(create_chat_state());
	let status = $state<ComposerStatus>('ready');
	/** The wire truth of the current failure — drives the honest error surface. */
	let wire_error = $state<string | null>(null);
	/** The pending client call awaiting the user's decision — never more than
	 *  one surfaces at a time; the queue drains one decision per resubmission. */
	let pending_confirmation = $state<PendingConfirmation | null>(null);
	/** The sessions-panel rows — the durable conversation list. */
	let conversations = $state<ConversationSummary[]>([]);

	let conversation_uuid: string | null = null;
	/** The last text actually sent on the wire — retry re-sends it verbatim. */
	let last_sent_text: string | null = null;
	/** Index of the live streaming assistant bubble in state.messages — the
	 *  mutation MUST go through the array: in Svelte 5 only access through
	 *  the reactive proxy triggers updates, a raw object reference does not. */
	let streaming_index: number | null = null;
	let stream_counter = 0;
	let loop_depth = 0;

	// ── Browser-brain placement state ────────────────────────────────────
	// 'probing' finché la capability probe non risolve; 'server' quando il
	// browser fisicamente non ha WebGPU — la wire server resta il contratto.
	let brain_state = $state<BrainState>('probing');
	let brain_progress = $state<BrainProgress | null>(null);
	let brain_error = $state<string | null>(null);
	// The configured model verbatim — the surface mirrors it to the user:
	// transparency about which brain answers is the contract, never an
	// anonymous black box.
	let brain_model_id = $state<string | null>(null);
	let brain: BrainClient | null = null;
	/** Parametri di generazione risolti dalla riga registry del modello —
	 *  letti una volta al boot, mai ri-negoziati a metà conversazione. */
	let brain_gen_params = {
		max_new_tokens: 256,
		temperature: 0.7,
		top_p: 0.9,
		repetition_penalty: 1.1,
	};
	/** The model-facing transcript of COMPLETED entries in AI SDK shape —
	 *  caller-owned history (B3). NEVER carries the in-flight user message:
	 *  the server pushes it onto the model input itself. Rebuilt wholesale
	 *  on open_conversation from the persisted rows. */
	let wire_history: Record<string, unknown>[] = [];
	/** wire_history length at the current turn's start — the first POST of a
	 *  turn sends exactly this prefix (prior turns only). */
	let turn_base_count = 0;
	/** Results of the current drain, flushed into the next resubmission. */
	let pending_queue: PendingConfirmation[] = [];
	let loop_results: { tool_call_id: string; tool_name: string; output: unknown }[] = [];

	/**
	 * Capability resolution + brain boot — the physical probe IS the only
	 * gate. WebGPU absent or adapterless → server placement, the wire
	 * contract untouched. Otherwise the configured model loads honestly:
	 * progress flows into the brain surface, a load failure surfaces its
	 * physical cause, never a silent hang.
	 */
	async function boot_brain(): Promise<void> {
		let adapter: unknown = null;
		try {
			adapter = typeof navigator !== 'undefined' && navigator.gpu
				? await navigator.gpu.requestAdapter()
				: null;
		} catch {
			adapter = null;
		}
		if (!adapter) {
			brain_state = 'server';
			return;
		}
		brain_state = 'loading';
		try {
			// The configured assistant model — rides the canonical helper of
			// the ui lib: the config_entry surface answers with its own
			// `{config_entries}` envelope (never `{rows}` — that shape belongs
			// to the batch-D1 entities), and a missing key is an honest boot
			// error, not a silent default (the operator must configure the brain).
			const entries = await fetchAiConfigEntries();
			const rawStr = entries.find((r) => r.key === 'ai_assistant_model')?.value ?? null;
			if (!rawStr) throw new Error('ai_assistant_model is not configured');
			const ref = parse_assistant_model_ref(rawStr);
			brain_model_id = ref.model_id;

			// The registry row carries dtype fallback, execution_config and
			// generation defaults — the worker contract reads them verbatim.
			const api = getServiceApi('nimue');
			const params = new URLSearchParams({ page_size: '5', page: '1' });
			params.set('filters[0][field]', 'model_id');
			params.set('filters[0][op]', '=');
			params.set('filters[0][value]', ref.model_id);
			const modelRes = await api(`/api/v1/entities/ai_model/list?${params.toString()}`);
			let row: BrainModelConfig | null = null;
			if (modelRes.ok) {
				const modelData = extJsonParse<{ rows: BrainModelConfig[] }>(await modelRes.text());
				row = modelData.rows?.[0] ?? null;
			}
			const dtype = ref.dtype ?? row?.dtype ?? 'q4f16';
			const exec = row?.execution_config ?? null;
			// Real type conversion at the boundary (data-model-conventions
			// exception, never decoration): ext-json decodes integral registry
			// values as BigInt, and the worker's sampler math mixes them with
			// floats — `Cannot mix BigInt and other types` is the physical
			// failure observed in the first live run. The wire contract of the
			// worker is plain js numbers.
			brain_gen_params = {
				max_new_tokens: Number(row?.max_tokens ?? 256),
				temperature: Number(row?.temperature ?? 0.7),
				top_p: Number(row?.top_p ?? 0.9),
				repetition_penalty: Number(row?.repetition_penalty ?? 1.1),
			};

			brain = createBrainClient(() => new Worker(BRAIN_WORKER_URL, { type: 'module' }), {
				on_progress: (p) => {
					brain_progress = p;
				},
				// Worker truth surfaces in the browser console — the constrained
				// outcome (action chosen, parse truth, object completeness) is
				// the forensic lifeline of the tools slice, invisible otherwise.
				on_debug: (step, payload) => {
					if (step === 'constrained_outcome' || step === 'gen_done' || step === 'prompt_tail') {
						console.debug(`[brain:${step}]`, payload);
					}
				},
			});
			await brain.load({
				model_id: ref.model_id,
				dtype,
				kv_cache_reuse: exec?.kv_cache_reuse ?? false,
				session_options: exec?.ort_session_options
					? extJsonParse(extJsonStringify(exec.ort_session_options))
					: undefined,
				wasm_num_threads: exec?.ort_num_threads !== undefined && exec?.ort_num_threads !== null ? Number(exec.ort_num_threads) : undefined,
			});
			brain_state = 'ready';
		} catch (e) {
			brain_state = 'error';
			brain_error = e instanceof Error ? e.message : 'brain load failed';
		}
	}

	/** The brain's model-facing transcript — the caller-owned history
	 *  flattened to plain text messages (the worker's chat-template shape).
	 *  Tool-era entries collapse to their textual truth: the browser brain
	 *  of this slice never sees tool structure, and that IS the honest
	 *  contract — a text brain gets the text. */
	function brain_messages(): BrainChatMessage[] {
		const out: BrainChatMessage[] = [];
		for (const h of wire_history) {
			const role = h.role as string;
			// 'tool' entries MUST pass through: their renderer produces the
			// user-role result envelope the system prompt promises — filtering
			// them out blinds the brain to every execution outcome (measured
			// 2026-12-18: the birth slice closed its turns on plausible
			// hallucination, never on the real result).
			if (role !== 'user' && role !== 'assistant' && role !== 'system' && role !== 'tool') continue;
			const content = h.content;
			if (typeof content === 'string') {
				out.push({ role: role as BrainChatMessage['role'], content });
				continue;
			}
			if (Array.isArray(content)) {
				// Tool-era entries render in the brain's own constrained dialect —
				// the assistant's calls as the JSON shape it was conditioned on,
				// the results as the user-role envelope the system prompt
				// promised. Text-only arrays fall through to the plain collapse.
				const tool_render = brain_render_tool_entry(role, content);
				if (tool_render) {
					out.push({ role: tool_render.role, content: tool_render.content });
					continue;
				}
				const text = content
					.filter((p): p is { type: string; text: string } => typeof p === 'object' && p !== null && (p as { type?: string }).type === 'text')
					.map((p) => p.text)
					.join('\n');
				if (text.length > 0) out.push({ role: role as BrainChatMessage['role'], content: text });
			}
		}
		return out;
	}

	/**
	 * One browser-brain turn: the user message is already in wire_history
	 * (send pushes it before dispatch — same shape as the server path).
	 * Tokens stream into the same bubble machinery as the SSE world; the
	 * completed turn is then persisted atomically through the write path.
	 */
	async function browser_turn(): Promise<void> {
		if (!brain) {
			status = 'error';
			wire_error = 'brain-unavailable';
			return;
		}
		status = 'streaming';
		wire_error = null;
		await brain_loop();
	}

	/**
	 * One iteration of the browser-brain tool loop (L1-brain-tools). When
	 * the page declares client tools, the generation is mechanically
	 * constrained into the bench-proven schema — the brain DECIDES, never
	 * acts: a committed call becomes a pending confirmation and the loop
	 * pauses for the user's consent, exactly like the server placement.
	 * The tool result re-enters the loop as the promised envelope, and the
	 * brain closes the turn with the user-facing answer. Without declared
	 * tools the contract is the plain conversation of the birth slice —
	 * no constraint, no schema, no dialect.
	 */
	async function brain_loop(): Promise<void> {
		if (!brain) return;
		const stream = create_stream_state();
		try {
			const tools_on = client_tools.length > 0;
			const messages: BrainChatMessage[] = [];
			if (tools_on) {
				messages.push({ role: 'system', content: build_brain_system_prompt(client_tools) });
			}
			messages.push(...brain_messages());
			const result = await brain.generate(
				messages,
				tools_on
					? { ...brain_gen_params, constraint_schema: build_brain_constraint_schema(client_tools) }
					: { ...brain_gen_params },
				(token) => {
					stream.streaming_text += token;
					upsert_assistant_bubble(stream);
				},
			);
			const final_text = result.text.length > 0 ? result.text : stream.streaming_text;
			if (final_text.length > 0 && final_text !== stream.streaming_text) {
				stream.streaming_text = final_text;
				upsert_assistant_bubble(stream);
			}

			if (result.tool_call && loop_depth < MAX_LOOP_STEPS) {
				const declaration = client_tools.find((t) => t.name === result.tool_call?.tool);
				const call_id = crypto.randomUUID();
				stream.tool_parts.push({
					kind: 'client',
					state: 'pending',
					tool: result.tool_call.tool,
					args: result.tool_call.args,
					tool_call_id: call_id,
				});
				upsert_assistant_bubble(stream);
				// Accompanying words (the schema permits text beside a call)
				// join the transcript as their own entry — the call itself
				// enters wire_history only at resolution time, pushed by
				// record_loop_resolution exactly like the server path.
				if (final_text.length > 0) {
					wire_history.push({ role: 'assistant', content: final_text });
				}

				if (declaration?.read_only === true) {
					// READ-ONLY AUTO-EXECUTION — the platform's own classification
					// ("so loop drivers can auto-execute safe calls", be-v3
					// generic-tools.ts verbatim). The user never clicks for looking:
					// consent is the price of mutation, not of reading what they
					// already own. Transparency is never optional: the tool part
					// renders with its outcome, and execution failure becomes the
					// honest output the brain reads.
					const call: PendingConfirmation = { tool_call_id: call_id, tool: result.tool_call.tool, args: result.tool_call.args };
					let output: unknown;
					try {
						output = await declaration.execute(call.args);
					} catch (e) {
						output = { error: e instanceof Error ? e.message : 'execution failed' };
					}
					record_loop_resolution(call, output);
					mark_part_resolved(call, output);
					// The loop continues autonomously — the result already sits in
					// wire_history and the next iteration reads it as the promised
					// envelope. The depth guard is the only brake the loop has. The
					// streaming index resets exactly like the server placement's
					// resubmit: each loop iteration owns its bubble — the tool part
					// of this one stays visible where the user saw it resolve.
					loop_depth++;
					streaming_index = null;
					await brain_loop();
					return;
				}

				// Mutations: the confirmation machine owns what happens next.
				// NEVER self-executing — the action waits for consent, in the
				// browser placement exactly as in the server placement.
				pending_queue = [{ tool_call_id: call_id, tool: result.tool_call.tool, args: result.tool_call.args }];
				pending_confirmation = pending_queue[0];
				// The turn is paused mid-flight — submitted is the truth: the
				// brain cannot continue until the user decides.
				status = 'submitted';
				return;
			}

			// The turn closes: the assistant text joins the durable-facing
			// history and the whole turn persists atomically — the rows
			// derive from the wire_history slice of this turn, so tool
			// calls and results travel with the exact shapes the
			// orchestrated path writes.
			if (final_text.length > 0) {
				wire_history.push({ role: 'assistant', content: final_text });
			}
			await persist_browser_turn();
			status = 'ready';
			void load_conversations();
		} catch (e) {
			status = 'error';
			wire_error = e instanceof Error ? e.message : 'generation failed';
		}
	}

	/** Atomic durability write of the completed browser turn — the server
	 *  couples the rows and stamps the watermark; continuity comes back as
	 *  the conversation uuid. A failed write is surfaced as the wire truth:
	 *  the answer the user just read is NOT durable, and pretending
	 *  otherwise is exactly the lie the memory contract exists against. */
	/** The turn's wire_history slice → persistence rows — user strings stay
	 *  plain text, assistant arrays carry text plus snake_case tool_calls,
	 *  tool entries become the tool rows of the loop. ONE transformation at
	 *  persistence time, never parallel accounting during the loop. */
	function turn_rows_from_history(): { role: string; content: Record<string, unknown> }[] {
		const rows: { role: string; content: Record<string, unknown> }[] = [];
		for (const entry of wire_history.slice(turn_base_count)) {
			const role = entry.role as string;
			const content = entry.content;
			if (typeof content === 'string') {
				if (content.length > 0) rows.push({ role, content: { text: content } });
				continue;
			}
			if (!Array.isArray(content)) continue;
			const parts = content as { type?: string; text?: string; toolCallId?: string; toolName?: string; input?: unknown; output?: { value?: unknown } }[];
			if (role === 'assistant') {
				const text = parts.filter((p) => p.type === 'text' && typeof p.text === 'string').map((p) => p.text).join(' ');
				const calls = parts.filter((p) => p.type === 'tool-call').map((p) => ({
					tool_call_id: p.toolCallId,
					tool_name: p.toolName,
					args: p.input ?? {},
				}));
				const row_content: Record<string, unknown> = {};
				if (text.length > 0) row_content.text = text;
				if (calls.length > 0) row_content.tool_calls = calls;
				if (Object.keys(row_content).length > 0) rows.push({ role, content: row_content });
				continue;
			}
			if (role === 'tool') {
				for (const p of parts.filter((x) => x.type === 'tool-result')) {
					rows.push({
						role: 'tool',
						content: { tool_call_id: p.toolCallId, tool_name: p.toolName, output: p.output?.value ?? null },
					});
				}
			}
		}
		return rows;
	}

	async function persist_browser_turn(): Promise<void> {
		const api = getServiceApi('nimue');
		const res = await api('/api/v1/actions/ai_chat_turn', {
			method: 'POST',
			// keepalive: the write outlives the page that started it — a reload
			// landing mid-persist must not orphan the turn the user just read
			// (the durability contract does not end at the tab's lifecycle).
			keepalive: true,
			// The SSE accept guard is enforcement-by-construction server-side:
			// a streaming route answers only clients that honestly declare the
			// stream they are about to consume. No header, no stream — 406.
			headers: { 'Content-Type': 'application/json' },
			body: extJsonStringify({
				conversation_uuid: conversation_uuid ?? undefined,
				messages: turn_rows_from_history(),
			}),
		});
		if (!res.ok) {
			throw new Error(`persist-failed-http-${res.status}`);
		}
		const data = extJsonParse<{ conversation_uuid: string }>(await res.text());
		if (!conversation_uuid && data.conversation_uuid) {
			conversation_uuid = data.conversation_uuid;
			localStorage.setItem(ACTIVE_CONVERSATION_KEY, data.conversation_uuid);
		}
	}

	function is_busy(): boolean {
		return status === 'submitted' || status === 'streaming' || pending_confirmation !== null;
	}

	function tool_declarations(): Record<string, unknown>[] | undefined {
		if (client_tools.length === 0) return undefined;
		return client_tools.map((t) => ({
			name: t.name,
			description: t.description,
			input_schema: t.input_schema,
		}));
	}

	/** Open (or update) the assistant bubble — triggered by the first text OR
	 *  the first tool part: a tool-only turn has no text and must still render. */
	function upsert_assistant_bubble(stream: { streaming_text: string; tool_parts: WireToolPart[] }): void {
		if (stream.streaming_text.length === 0 && stream.tool_parts.length === 0) return;
		if (streaming_index === null) {
			streaming_index = state.messages.length;
			state.messages.push({
				id: `a${++stream_counter}`,
				role: 'assistant',
				text: stream.streaming_text,
				tool_parts: stream.tool_parts,
			});
		} else {
			state.messages[streaming_index].text = stream.streaming_text;
			state.messages[streaming_index].tool_parts = stream.tool_parts;
		}
	}

	async function post_wire(body: Record<string, unknown>): Promise<Response | null> {
		try {
			return await fetch(WIRE_URL, {
				method: 'POST',
				credentials: 'include',
				// The SSE accept guard is enforcement-by-construction server-side:
				// a streaming route answers only clients that honestly declare the
				// stream they are about to consume. No header, no stream — 406.
				headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
				body: extJsonStringify(body),
			});
		} catch {
			return null;
		}
	}

	/**
	 * One wire round trip: either a user-message turn (`message`) or a
	 * tool-loop continuation (`tool_results`). Never both — the contract
	 * accepts either shape, one per trip. The history is prior turns only
	 * for a user turn (the server pushes the new message itself) and the
	 * full transcript for a loop continuation (no new message exists).
	 */
	async function wire_round_trip(params: {
		message?: string;
		tool_results?: { tool_call_id: string; tool_name: string; output: unknown }[];
	}): Promise<void> {
		status = 'submitted';
		wire_error = null;
		const stream = create_stream_state();
		const parser = create_sse_parser();
		const history = params.message !== undefined
			? wire_history.slice(0, turn_base_count)
			: wire_history;

		const res = await post_wire({
			message: params.message,
			tool_results: params.tool_results,
			conversation_uuid: conversation_uuid ?? undefined,
			history,
			tools: tool_declarations(),
		});

		if (!res) {
			// Network-level failure — the request may never have left the
			// machine. The wire truth: no answer can arrive.
			status = 'error';
			wire_error = 'network-unreachable';
			return;
		}

		// Conversation continuity — the proxy forwards the header; the next
		// send rides the same row instead of orphaning a new one.
		const uuid_header = res.headers.get('X-Conversation-UUID');
		if (uuid_header && !conversation_uuid) {
			conversation_uuid = uuid_header;
			localStorage.setItem(ACTIVE_CONVERSATION_KEY, uuid_header);
		}

		if (!res.ok || !res.body) {
			let detail = `http-${res.status}`;
			try {
				const body = extJsonParse<{ detail?: string }>(await res.text());
				if (body.detail) detail = body.detail;
			} catch {
				// non-json error body — the status is the truth we have
			}
			status = 'error';
			wire_error = detail;
			return;
		}

		status = 'streaming';
		const reader = res.body.getReader();
		const decoder = new TextDecoder();
		try {
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				for (const frame of parser.feed(decoder.decode(value, { stream: true }))) {
					reduce_wire_event(stream, frame);
					upsert_assistant_bubble(stream);
					if (stream.status === 'error') break;
				}
				if (stream.status === 'error') break;
			}
		} catch {
			// Reader aborted mid-stream — same honesty class as a wire error.
			if (stream.status === 'streaming') {
				stream.status = 'error';
				stream.error = 'stream-interrupted';
			}
		}

		if (stream.status === 'error') {
			status = 'error';
			wire_error = stream.error;
			return;
		}

		// Stream closed clean. The tool era: pending client calls become the
		// user's decision queue — the action NEVER executes itself.
		const pendings = stream.tool_parts
			.filter((p) => p.kind === 'client' && p.state === 'pending' && typeof p.tool_call_id === 'string')
			.map((p) => ({ tool_call_id: p.tool_call_id as string, tool: p.tool, args: p.args }));

		if (pendings.length > 0 && loop_depth < MAX_LOOP_STEPS) {
			pending_queue = pendings;
			// The unified processor owns what happens next: read-only heads
			// auto-execute inline, the first mutating call surfaces for consent.
			void process_queue();
			return;
		}

		// The turn closes: the assistant text joins the durable-facing history.
		if (stream.streaming_text.length > 0) {
			wire_history.push({ role: 'assistant', content: stream.streaming_text });
		}
		status = 'ready';
		void load_conversations();
	}

	/** Record the resolution into the loop transcript — assistant call first,
	 *  then the result, in the AI SDK shape the model expects. */
	function record_loop_resolution(call: PendingConfirmation, output: unknown): void {
		wire_history.push({
			role: 'assistant',
			content: [{ type: 'tool-call', toolCallId: call.tool_call_id, toolName: call.tool, input: call.args }],
		});
		wire_history.push({
			role: 'tool',
			content: [{
				type: 'tool-result',
				toolCallId: call.tool_call_id,
				toolName: call.tool,
				output: { type: 'json', value: output ?? null },
			}],
		});
		loop_results.push({ tool_call_id: call.tool_call_id, tool_name: call.tool, output: output ?? null });
	}

	/** Drain finished → resubmit the loop with the accumulated results.
	 *  Placement dispatch: a ready browser brain continues the loop LOCALLY
	 *  — the tool result already sits in wire_history (record_loop_resolution
	 *  pushed it), the next iteration reads it as the promised envelope. */
	function resubmit_loop(): void {
		loop_depth++;
		streaming_index = null;
		if (brain_state === 'ready' && brain) {
			status = 'streaming';
			void brain_loop();
			return;
		}
		const tool_results = loop_results;
		loop_results = [];
		void wire_round_trip({ tool_results });
	}

	/** Advance the decision queue — resubmit when it is empty. */
	/** The unified decision-queue processor — one semantics for both
	 *  placements: read-only heads execute inline without ever surfacing
	 *  (the platform classifies them safe exactly so loop drivers can
	 *  auto-execute them), the first mutating call surfaces for the user's
	 *  consent. Order is preserved exactly: a read sitting BEHIND a gate
	 *  waits for the gate's decision like everything else — causality is
	 *  never reordered. */
	async function process_queue(): Promise<void> {
		while (pending_queue.length > 0) {
			const head = pending_queue[0];
			const declaration = client_tools.find((t) => t.name === head.tool);
			if (declaration?.read_only !== true) break;
			let output: unknown;
			try {
				output = await declaration.execute(head.args);
			} catch (e) {
				output = { error: e instanceof Error ? e.message : 'execution failed' };
			}
			record_loop_resolution(head, output);
			mark_part_resolved(head, output);
			pending_queue.shift();
		}
		if (pending_queue.length > 0) {
			pending_confirmation = pending_queue[0];
			// The turn is paused mid-flight — submitted is the truth: the brain
			// cannot continue until the user decides.
			status = 'submitted';
			return;
		}
		pending_confirmation = null;
		if (loop_results.length > 0) {
			resubmit_loop();
		} else {
			status = 'ready';
		}
	}

	function advance_queue(): void {
		pending_queue.shift();
		void process_queue();
	}

	/**
	 * The user approved the pending call: execute the tool locally, record
	 * the result, drain forward. Execution failure is not a wire error — it
	 * is the honest output the brain must see.
	 */
	async function confirm(): Promise<void> {
		const call = pending_confirmation;
		if (!call) return;
		const tool = client_tools.find((t) => t.name === call.tool);
		let output: unknown;
		if (!tool) {
			output = { error: `tool '${call.tool}' is not declared by this page` };
		} else {
			try {
				output = await tool.execute(call.args);
			} catch (e) {
				output = { error: e instanceof Error ? e.message : 'execution failed' };
			}
		}
		record_loop_resolution(call, output);
		// Mark the transcript part resolved — the tool element shows the outcome.
		mark_part_resolved(call, output);
		advance_queue();
	}

	/**
	 * The user declined — a first-class answer, never an error: the brain
	 * receives {declined: true} and closes the turn gracefully.
	 */
	function dismiss(): void {
		const call = pending_confirmation;
		if (!call) return;
		const output = { declined: true };
		record_loop_resolution(call, output);
		mark_part_resolved(call, output);
		advance_queue();
	}

	function mark_part_resolved(call: PendingConfirmation, output: unknown): void {
		if (streaming_index === null) return;
		const parts = state.messages[streaming_index]?.tool_parts;
		if (!parts) return;
		const part = parts.find((p) => p.tool_call_id === call.tool_call_id);
		if (part) {
			part.state = 'result';
			part.result = output;
		}
	}

	function send(raw_text: string): void {
		if (is_busy()) return;
		const trimmed = raw_text.trim();
		if (!trimmed) return;
		const message = append_user_message(state, raw_text);
		if (!message) return;
		// A new turn clears the previous failure surface — the retry affordance
		// belongs to the turn that failed, not to the next one.
		streaming_index = null;
		loop_depth = 0;
		turn_base_count = wire_history.length;
		// The user entry joins the caller-owned transcript immediately — the
		// first POST never carries it (the server pushes it), the loop
		// continuation does (no server-side push exists there).
		wire_history.push({ role: 'user', content: trimmed });
		last_sent_text = trimmed;
		// Placement dispatch: a ready browser brain answers locally — no
		// server ever sees the inference. Anything else rides the wire.
		if (brain_state === 'ready' && brain) {
			void browser_turn();
		} else {
			void wire_round_trip({ message: trimmed });
		}
	}

	/**
	 * Re-send the last message after a failure. The wire contract has no
	 * "regenerate" verb — a message IS the turn — so retry is an honest new
	 * turn with the same text: correct both when the first attempt died
	 * before persistence (nothing duplicated) and after it (the transcript
	 * truthfully records that the user asked again).
	 */
	function retry(): void {
		if (is_busy() || !last_sent_text) return;
		streaming_index = null;
		loop_depth = 0;
		turn_base_count = wire_history.length;
		wire_history.push({ role: 'user', content: last_sent_text });
		// Same placement dispatch as send() — a retry of a browser-brain turn
		// must never fall onto the server wire (no inference runtime exists
		// there in the browser-placement world).
		if (brain_state === 'ready' && brain) {
			void browser_turn();
		} else {
			void wire_round_trip({ message: last_sent_text });
		}
	}

	/** The durable conversation list — the sessions panel content.
	 *  Rides the canonical ownership-scoped entity surface (batch D1):
	 *  `/svc/ai/api/v1/entities/ai_conversation/list` — the owner filter is
	 *  server-side (the ONLY_MINE binding), the default sort IS the activity
	 *  watermark ordering. No filter, no sort param — the surface is the contract. */
	async function load_conversations(): Promise<void> {
		try {
			const api = getServiceApi('nimue');
			const params = new URLSearchParams({ page_size: '50', page: '1' });
			const res = await api(`/api/v1/entities/ai_conversation/list?${params.toString()}`);
			if (!res.ok) return;
			const data = extJsonParse<{ rows: ConversationSummary[] }>(await res.text());
			conversations = data.rows ?? [];
		} catch {
			// a failed list load is honest silence — the panel keeps what it has
		}
	}

	/**
	 * Open a persisted conversation: both consumers rebuild from the same
	 * rows — the render transcript (bubbles + tool parts) and the
	 * model-facing history. Subsequent sends ride THIS conversation — never
	 * an orphaned duplicate.
	 */
	async function open_conversation(uuid: string): Promise<void> {
		if (is_busy()) return;
		try {
			const api = getServiceApi('nimue');
			// Canonical entity surface (batch D1): messages filtered by parent,
			// ownership enforced server-side, default sort created_at asc —
			// the write order. Paginated honestly: a long session never
			// silently truncates, every persisted row is fetched.
			const rows: PersistedMessage[] = [];
			let page = 1;
			for (;;) {
				const params = new URLSearchParams({ page_size: '100', page: String(page) });
				params.set('filters[0][field]', 'conversation_uuid');
				params.set('filters[0][op]', '=');
				params.set('filters[0][value]', uuid);
				const res = await api(`/api/v1/entities/ai_message/list?${params.toString()}`);
				if (!res.ok) return;
				const data = extJsonParse<{ rows: PersistedMessage[]; total?: bigint | number }>(await res.text());
				rows.push(...(data.rows ?? []));
				const total = data.total !== undefined ? Number(data.total) : undefined;
				if ((data.rows ?? []).length < 100 || (total !== undefined && rows.length >= total)) break;
				page++;
			}
			if (rows.length === 0) {
				// A conversation that yields no rows does not exist (the first
				// persist always writes rows) — never activate a ghost: the
				// next turn would silently belong to a dead parent.
				localStorage.removeItem(ACTIVE_CONVERSATION_KEY);
				return;
			}
			conversation_uuid = uuid;
			localStorage.setItem(ACTIVE_CONVERSATION_KEY, uuid);
			state.messages = rows_to_transcript(rows);
			wire_history = rows_to_history(rows);
			streaming_index = null;
			stream_counter = state.messages.length;
			loop_depth = 0;
			pending_confirmation = null;
			pending_queue = [];
			loop_results = [];
			status = 'ready';
			wire_error = null;
		} catch {
			// a failed open leaves the current state untouched — never a half-transcript
		}
	}

	/** Start a genuinely new conversation — the honest empty state. */
	function new_conversation(): void {
		if (is_busy()) return;
		conversation_uuid = null;
		localStorage.removeItem(ACTIVE_CONVERSATION_KEY);
		state.messages = [];
		wire_history = [];
		streaming_index = null;
		stream_counter = 0;
		loop_depth = 0;
		pending_confirmation = null;
		pending_queue = [];
		loop_results = [];
		last_sent_text = null;
		status = 'ready';
		wire_error = null;
	}

	// The sessions panel is populated at boot — the durable list is the
	// first thing the user sees, before any turn happens.
	void load_conversations();
	// The conversation the user was in reopens by itself — a reload is an
	// accident of the medium, never the end of the memory. The rows come
	// back from the server even though inference never touched it.
	const remembered = typeof localStorage !== 'undefined' ? localStorage.getItem(ACTIVE_CONVERSATION_KEY) : null;
	if (remembered) void open_conversation(remembered);
	// Capability resolution + brain load start immediately — the download
	// is the long pole of the first visit and every second it starts late
	// is a second the user waits at the composer.
	void boot_brain();

	return {
		get messages() {
			return state.messages;
		},
		get status() {
			return status;
		},
		get wire_error() {
			return wire_error;
		},
		get can_retry() {
			return status === 'error' && last_sent_text !== null;
		},
		get busy() {
			return is_busy();
		},
		get pending_confirmation() {
			return pending_confirmation;
		},
		get conversations() {
			return conversations;
		},
		get brain_state() {
			return brain_state;
		},
		get brain_progress() {
			return brain_progress;
		},
		get brain_error() {
			return brain_error;
		},
		get brain_model_id() {
			return brain_model_id;
		},
		/** In browser placement the composer is honest only when the brain
		 *  can actually answer — loading/error states gate it with the
		 *  explanation visible in the brain surface, never a dead input. */
		get brain_gated() {
			return brain_state !== 'server' && brain_state !== 'ready';
		},
		get current_conversation_uuid() {
			return conversation_uuid;
		},
		send,
		retry,
		retry_brain: () => {
			if (brain_state !== 'error') return;
			brain_error = null;
			void boot_brain();
		},
		confirm,
		dismiss,
		load_conversations,
		open_conversation,
		new_conversation,
		/** Register additional client tools after construction — the platform
		 *  MCP catalog arrives asynchronously at page boot, and the constraint
		 *  schema + system prompt are rebuilt per turn, so registration takes
		 *  effect from the next generation. Tools whose name collides with an
		 *  already-registered one are replaced, never duplicated. */
		register_client_tools: (tools: WireClientTool[]) => {
			for (const tool of tools) {
				const existing = client_tools.findIndex((t) => t.name === tool.name);
				if (existing >= 0) {
					client_tools[existing] = tool;
				} else {
					client_tools.push(tool);
				}
			}
		},
	};
}
