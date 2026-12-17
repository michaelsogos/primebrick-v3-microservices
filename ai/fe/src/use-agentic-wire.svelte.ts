/**
 * use-agentic-wire — the wire-connected chat composable (L1.b).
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
 * History is caller-owned by the wire contract (B3): this composable
 * rebuilds it from the live page-session transcript — durable reload of
 * past conversations is L2 scope.
 */
import { extJsonParse, extJsonStringify } from '@primebrick/core';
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
} from './agentic-wire.js';

export type ComposerStatus = 'ready' | 'submitted' | 'streaming' | 'error';

const WIRE_URL = '/api/v1/ai/chat';

export function useAgenticWire() {
	const state: ChatState = $state(create_chat_state());
	let status = $state<ComposerStatus>('ready');
	/** The wire truth of the current failure — drives the honest error surface. */
	let wire_error = $state<string | null>(null);

	let conversation_uuid: string | null = null;
	/** The last text actually sent on the wire — retry re-sends it verbatim. */
	let last_sent_text: string | null = null;
	/** Index of the live streaming assistant bubble in state.messages — the
	 *  mutation MUST go through the array: in Svelte 5 only access through
	 *  the reactive proxy triggers updates, a raw object reference does not. */
	let streaming_index: number | null = null;
	let stream_counter = 0;

	function is_busy(): boolean {
		return status === 'submitted' || status === 'streaming';
	}

	/** Caller-owned transcript for the wire (B3) — this page session only. */
	function build_history(): Record<string, unknown>[] {
		return state.messages
			.filter((m) => m.text.length > 0)
			.map((m) => ({ role: m.role, content: m.text }));
	}

	async function wire_round_trip(text: string): Promise<void> {
		status = 'submitted';
		wire_error = null;
		const stream = create_stream_state();
		const parser = create_sse_parser();

		let res: Response;
		try {
			res = await fetch(WIRE_URL, {
				method: 'POST',
				credentials: 'include',
				headers: { 'Content-Type': 'application/json' },
				body: extJsonStringify({
					message: text,
					conversation_uuid: conversation_uuid ?? undefined,
					history: build_history(),
				}),
			});
		} catch {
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
					// The first text opens the assistant bubble — before that the
					// bubble does not exist and cannot render empty.
					if (stream.streaming_text.length > 0) {
						if (streaming_index === null) {
							streaming_index = state.messages.length;
							state.messages.push({
								id: `a${++stream_counter}`,
								role: 'assistant',
								text: stream.streaming_text,
							});
						} else {
							state.messages[streaming_index].text = stream.streaming_text;
						}
					}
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
		// Stream closed without an error event — done (with or without text:
		// a brain that answers empty produces no bubble, which IS the truth).
		status = 'ready';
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
		last_sent_text = trimmed;
		void wire_round_trip(trimmed);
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
		void wire_round_trip(last_sent_text);
	}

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
		send,
		retry,
	};
}
