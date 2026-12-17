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
import { getServiceApi } from '@primebrick/ui';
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
	type WireToolPart,
} from './agentic-wire.js';

export type ComposerStatus = 'ready' | 'submitted' | 'streaming' | 'error';

const WIRE_URL = '/svc/ai/api/v1/actions/ai-chat';
// The conversations/messages surface is the canonical entity CRUD —
// `/api/v1/entities/ai_conversation|ai_message/list` on the 'ai' service-api
// slot (bound to /svc/ai by the host). The bespoke /api/v1/ai/conversations
// routes were retired by batch D1 (ownership-scoped canonical entities).

/** Hard cap on chained tool-loop continuations in one turn — the drain can
 *  never run away by construction (the shell reference uses the same class
 *  of budget). */
const MAX_LOOP_STEPS = 8;

/** A client tool the page owns: the wire declaration rides the POST body,
 *  the execute runs locally after the user's explicit confirmation. */
export interface WireClientTool {
	name: string;
	description: string;
	input_schema: unknown;
	execute: (args: unknown) => unknown | Promise<unknown>;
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

export function useAgenticWire(options?: { tools?: WireClientTool[] }) {
	const client_tools = options?.tools ?? [];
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
				headers: { 'Content-Type': 'application/json' },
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
			pending_confirmation = pending_queue[0];
			// The turn is paused mid-flight — submitted is the truth: the brain
			// cannot continue until the user decides.
			status = 'submitted';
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

	/** Drain finished → resubmit the loop with the accumulated results. */
	function resubmit_loop(): void {
		loop_depth++;
		const tool_results = loop_results;
		loop_results = [];
		streaming_index = null;
		void wire_round_trip({ tool_results });
	}

	/** Advance the decision queue — resubmit when it is empty. */
	function advance_queue(): void {
		pending_queue.shift();
		if (pending_queue.length > 0) {
			pending_confirmation = pending_queue[0];
			return;
		}
		pending_confirmation = null;
		if (loop_results.length > 0) {
			resubmit_loop();
		} else {
			status = 'ready';
		}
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
		void wire_round_trip({ message: trimmed });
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
		void wire_round_trip({ message: last_sent_text });
	}

	/** The durable conversation list — the sessions panel content.
	 *  Rides the canonical ownership-scoped entity surface (batch D1):
	 *  `/svc/ai/api/v1/entities/ai_conversation/list` — the owner filter is
	 *  server-side (the ONLY_MINE binding), the default sort IS the activity
	 *  watermark ordering. No filter, no sort param — the surface is the contract. */
	async function load_conversations(): Promise<void> {
		try {
			const api = getServiceApi('ai');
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
			const api = getServiceApi('ai');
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
			conversation_uuid = uuid;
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
		get current_conversation_uuid() {
			return conversation_uuid;
		},
		send,
		retry,
		confirm,
		dismiss,
		load_conversations,
		open_conversation,
		new_conversation,
	};
}
