/**
 * agentic-wire — pure normalization logic for the assistant wire (L1.b).
 *
 * Owns the two correctness-critical interpretations of the wire dialect, in
 * node-testable pure form (no svelte, no DOM, no fetch):
 *
 *   1. SSE frame extraction — the stream is bytes; frames are separated by
 *      blank lines and may split ANYWHERE across network chunks. A partial
 *      frame must never be parsed early, a completed one never delayed.
 *      Multi-byte characters are the caller's concern (streaming
 *      TextDecoder upstream) — this parser works on the decoded string.
 *
 *   2. wire event → stream-state reduction — the SSE dialect
 *      (text-delta / finish / error plus the tool era: tool-call /
 *      tool-result / client-tool-call) reduces into the state the chrome
 *      renders: text accumulates in order, tool invocations become parts
 *      in wire order, finish closes done, error surfaces truth — never
 *      silent, never losing what already streamed.
 *
 * The chrome never reads the wire directly (cerebellum plan E11.1): this
 * module is the only place the dialect is interpreted.
 */

import { extJsonParse } from '@primebrick/core';

export interface SseFrame {
	event: string;
	data: string;
}

/**
 * Stateful SSE frame parser. `feed` accepts an arbitrary chunk of the
 * decoded stream and returns only the frames completed by it — the remainder
 * is buffered internally until its terminating blank line arrives.
 *
 * Wire format (W3C EventSource): frames are `field: value` lines terminated
 * by a blank line; multiple `data:` lines in one frame join with '\n';
 * lines starting with ':' are comments (keep-alives) and frames carrying no
 * data are dropped — they exist only as transport heartbeats.
 */
export function create_sse_parser(): { feed(chunk: string): SseFrame[] } {
	let buffer = '';

	return {
		feed(chunk: string): SseFrame[] {
			buffer += chunk;
			const frames: SseFrame[] = [];
			let boundary = buffer.indexOf('\n\n');
			while (boundary !== -1) {
				const raw = buffer.slice(0, boundary);
				buffer = buffer.slice(boundary + 2);
				const frame = parse_frame(raw);
				if (frame) frames.push(frame);
				boundary = buffer.indexOf('\n\n');
			}
			return frames;
		},
	};
}

function parse_frame(raw: string): SseFrame | null {
	let event = '';
	const data_lines: string[] = [];
	for (const line of raw.split('\n')) {
		if (line.startsWith(':')) continue; // comment / keep-alive
		const colon = line.indexOf(':');
		if (colon === -1) continue;
		const field = line.slice(0, colon);
		// Per spec a single leading space after the colon is stripped.
		const value = line.slice(colon + 1).replace(/^ /, '');
		if (field === 'event') event = value;
		else if (field === 'data') data_lines.push(value);
	}
	if (data_lines.length === 0) return null;
	return { event, data: data_lines.join('\n') };
}

// ─── Stream reduction ────────────────────────────────────────────────────────

export type StreamStatus = 'streaming' | 'done' | 'error';

/**
 * A tool invocation as it appears in the wire order — the renderable unit
 * the chrome consumes (L1.c). Server tools resolve on-stream (called →
 * result); client tools stay pending — their resolution is the caller's
 * decision, not a wire event.
 */
export interface WireToolPart {
	/** server: executed by the orchestrator; client: execution is the caller's. */
	kind: 'server' | 'client';
	tool: string;
	args: unknown;
	state: 'called' | 'result' | 'pending';
	result?: unknown;
	/** Client calls only — the id the caller echoes back in tool_results. */
	tool_call_id?: string;
}

export interface WireStreamState {
	/** Text accumulated from text-delta events, in wire order. */
	streaming_text: string;
	status: StreamStatus;
	/** The wire truth when status is 'error' — never rewritten, never hidden. */
	error: string | null;
	/** Tool invocations in wire order — never collapsed, never reordered. */
	tool_parts: WireToolPart[];
}

export function create_stream_state(): WireStreamState {
	return { streaming_text: '', status: 'streaming', error: null, tool_parts: [] };
}

/**
 * Reduce one wire frame into the stream state. The frame's `data` is the
 * ext-json payload verbatim as the server wrote it — parsing failures are
 * ignored rather than fatal: one malformed frame must never kill an answer
 * that is still streaming.
 *
 * Tool-era events reduce into ordered parts (L1.c): the chrome renders
 * what the assistant asked and what happened — never raw wire frames.
 */
export function reduce_wire_event(state: WireStreamState, frame: SseFrame): void {
	let payload: unknown;
	try {
		payload = extJsonParse(frame.data);
	} catch {
		return;
	}
	const data = payload as Record<string, unknown>;

	switch (frame.event) {
		case 'text-delta': {
			if (typeof data.text === 'string') state.streaming_text += data.text;
			break;
		}
		case 'finish': {
			// The finish payload carries the full text — the authoritative
			// closing shape — but partial streams may deviate; what the user
			// already saw must never shrink. Take the longer truth.
			if (typeof data.text === 'string' && data.text.length > state.streaming_text.length) {
				state.streaming_text = data.text;
			}
			if (state.status === 'streaming') state.status = 'done';
			break;
		}
		case 'tool-call': {
			// Every invocation opens a part — for client tools the
			// client-tool-call event arrives right after and converts it;
			// for server tools the result resolves it.
			if (typeof data.tool === 'string') {
				state.tool_parts.push({
					kind: 'server',
					tool: data.tool,
					args: data.args,
					state: 'called',
				});
			}
			break;
		}
		case 'tool-result': {
			// Resolve the most recent unresolved part for this tool — never
			// invent a phantom part for a call the stream never showed.
			if (typeof data.tool === 'string') {
				for (let i = state.tool_parts.length - 1; i >= 0; i--) {
					const part = state.tool_parts[i];
					if (part.tool === data.tool && part.state === 'called') {
						part.state = 'result';
						part.result = data.result;
						break;
					}
				}
			}
			break;
		}
		case 'client-tool-call': {
			// The orchestrator emits tool-call AND client-tool-call for the
			// same invocation — convert the pending part rather than doubling
			// it. The part becomes the caller's decision object.
			if (typeof data.tool === 'string') {
				let converted = false;
				for (let i = state.tool_parts.length - 1; i >= 0; i--) {
					const part = state.tool_parts[i];
					if (part.tool === data.tool && part.kind === 'server' && part.state === 'called') {
						part.kind = 'client';
						part.state = 'pending';
						part.tool_call_id = typeof data.tool_call_id === 'string' ? data.tool_call_id : undefined;
						converted = true;
						break;
					}
				}
				if (!converted) {
					state.tool_parts.push({
						kind: 'client',
						tool: data.tool,
						args: data.args,
						state: 'pending',
						tool_call_id: typeof data.tool_call_id === 'string' ? data.tool_call_id : undefined,
					});
				}
			}
			break;
		}
		case 'error': {
			state.status = 'error';
			state.error = typeof data.message === 'string' ? data.message : 'unknown wire error';
			break;
		}
		default:
			// Unknown / future events (reasoning, sources) — transparent: one
			// unrecognized frame must never kill a turn that is still streaming.
			break;
	}
}
