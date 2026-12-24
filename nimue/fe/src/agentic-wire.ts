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

import { extJsonParse, extJsonStringify } from '@primebrick/core';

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

// ─── Browser-brain tool dialect (L1-brain-tools) ─────────────────────────────
//
// The bench science (quality-battery, measured in-browser on this exact
// stack): a 4B-class local model uses tools reliably ONLY under the
// mechanical constraint — 100% schema compliance in arm-C, prompt-only arms
// collapse. These builders are the production rendering of that science:
// the Italian system prompt dialect and the dynamic constraint schema,
// derived from the page's declared client tools. Pure functions — the
// composable owns reactivity, these own the dialect.

export interface BrainToolDeclaration {
	name: string;
	description: string;
	input_schema: Record<string, unknown>;
}

/** The tool-result envelope — the exact shape the system prompt promises
 *  the model, delivered as a user-role message after execution. The
 *  constraint never cares about input dialects; the model just needs to
 *  read the output it is being handed — one shape, promised verbatim. */
export function brain_tool_result_envelope(tool: string, output: unknown): string {
	return `[risultato strumento "${tool}"] ` + extJsonStringify(output ?? null);
}

/** The system prompt — bench science verbatim in shape, dynamic in the
 *  catalog: ONLY the declared tools exist for the model, the exactly-one-
 *  object contract is stated literally, and the feedback envelope is
 *  promised in the same words the loop will deliver. Template literal:
 *  real newlines, zero escaping — the prompt IS the literal. */
export function build_brain_system_prompt(tools: BrainToolDeclaration[]): string {
	const catalog = tools.map((t) => {
		const props = (t.input_schema?.properties ?? {}) as Record<string, unknown>;
		const args: Record<string, string> = {};
		for (const key of Object.keys(props)) {
			const prop = props[key] as { type?: string; description?: string };
			const type = prop?.type ?? 'string';
			// The per-argument meaning — the zod-derived MCP schemas carry it
			// and a small model needs it verbatim, never paraphrased. Bounded:
			// the catalog rides every generation, size is physics.
			const desc = typeof prop?.description === 'string' ? prop.description.slice(0, 120) : '';
			args[key] = desc.length > 0 ? `${type} — ${desc}` : type;
		}
		return { name: t.name, description: t.description, args };
	});
	return `Sei un assistente aziendale. Puoi usare SOLO questi strumenti:
${extJsonStringify(catalog)}
Rispondi SEMPRE con esattamente un oggetto JSON e nessun altro testo:
- per chiamare uno strumento: {"action":"call","tool":"<nome>","args":{...}}
- per rispondere all'utente, se nessuno strumento è adatto oppure dopo aver ricevuto un risultato: {"action":"respond","text":"<la risposta in italiano, in linguaggio naturale>"}
Dopo una chiamata confermata, il risultato ti arriva in un messaggio utente nella forma: [risultato strumento "<nome>"] <json> — usalo per formulare la risposta.
Non inventare dati e non scegliere al posto dell'utente.`;
}

/** The dynamic constraint schema — the mechanical straitjacket. Strict
 *  single-object shape because root composition (oneOf/anyOf) is
 *  empirically broken upstream; the tool enum is exactly the declared
 *  catalog — a hallucinated tool name is PHYSICALLY unscoreable, which is
 *  the entire point of constraining instead of prompting. Args properties
 *  are the union of every tool's inputs (semantic pairing is measured
 *  behavior, never schema-imposed — bench doctrine verbatim). */
export function build_brain_constraint_schema(tools: BrainToolDeclaration[]): Record<string, unknown> {
	const argProps: Record<string, unknown> = {};
	for (const t of tools) {
		const props = (t.input_schema?.properties ?? {}) as Record<string, unknown>;
		for (const [key, value] of Object.entries(props)) {
			if (!(key in argProps)) argProps[key] = value;
		}
	}
	return {
		type: 'object',
		properties: {
			action: { enum: ['call', 'respond'] },
			tool: { enum: tools.map((t) => t.name) },
			args: { type: 'object', properties: argProps, additionalProperties: false },
			text: { type: 'string' },
		},
		required: ['action'],
		additionalProperties: false,
	};
}

/** Render one tool-era wire-history entry into the brain's model-facing
 *  dialect. Assistant tool-call entries become the model's own constrained
 *  output shape (the dialect it was conditioned on); tool results become
 *  the user-role envelope the system prompt promised. Returns null for
 *  entries the brain must not see. */
export function brain_render_tool_entry(
	role: string,
	content: unknown,
): { role: 'user' | 'assistant'; content: string } | null {
	if (!Array.isArray(content)) return null;
	const parts = content as { type?: string; toolName?: string; input?: unknown; output?: { value?: unknown } }[];
	const call = parts.find((p) => p.type === 'tool-call');
	if (role === 'assistant' && call) {
		return {
			role: 'assistant',
			content: extJsonStringify({ action: 'call', tool: call.toolName, args: call.input ?? {} }),
		};
	}
	const result = parts.find((p) => p.type === 'tool-result');
	if (role === 'tool' && result) {
		return {
			role: 'user',
			content: brain_tool_result_envelope(result.toolName ?? 'unknown', result.output?.value ?? null),
		};
	}
	return null;
}

/** One entry of the platform's generic MCP catalog — the shape
 *  GET /api/v1/system/mcp/tools answers (be-v3 generic-tools.ts). */
export interface McpCatalogEntry {
	name: string;
	title?: string;
	description: string;
	input_schema: Record<string, unknown>;
	read_only?: boolean;
}

/** Curate the platform catalog into the brain's tool declarations — the
 *  brain never sees the whole catalog: writes and service management stay
 *  out until their own slice ratifies them, and search_docs requires a
 *  pre-computed embedding the browser cannot produce yet. The filter is
 *  an allowlist exactly so that a future catalog addition never leaks
 *  into the brain unreviewed. */
export function mcp_tools_from_catalog(
	catalog: McpCatalogEntry[],
	allowed_names: string[],
): { name: string; description: string; input_schema: Record<string, unknown>; read_only: boolean }[] {
	const out: { name: string; description: string; input_schema: Record<string, unknown>; read_only: boolean }[] = [];
	for (const name of allowed_names) {
		const entry = catalog.find((e) => e.name === name);
		if (!entry) continue;
		out.push({
			name: entry.name,
			description: entry.description,
			input_schema: entry.input_schema ?? { type: 'object' },
			read_only: entry.read_only === true,
		});
	}
	return out;
}

/** The serialized size budget of one tool result handed back to the
 *  brain — the result rides the prefill of every subsequent generation in
 *  the loop, and a 4B-class model pays that context in latency and in
 *  attention dilution. 3000 chars of JSON is roughly a page of data:
 *  enough to answer, never enough to drown the turn. */
export const BRAIN_TOOL_RESULT_BUDGET = 3000;

/** Unwrap the MCP REST envelope into the plain payload the brain reads.
 *  POST /api/v1/system/mcp/call answers a CallToolResult — content blocks
 *  whose text is the serialized result. The brain never sees the
 *  envelope: errors become `{error}` honest outputs (the model must read
 *  failure exactly like success), payloads over the budget are truncated
 *  with a visible marker — a truncated JSON string is not parseable, but
 *  the model does not parse it programmatically: it READS it, and the
 *  marker tells it the data continues. */
export function unwrap_mcp_result(payload: unknown, budget: number = BRAIN_TOOL_RESULT_BUDGET): unknown {
	const envelope = payload as { content?: { type?: string; text?: string }[]; isError?: boolean } | null;
	const text = envelope?.content?.[0]?.text;
	if (typeof text !== 'string') {
		return { error: 'empty tool response' };
	}
	if (envelope?.isError === true) {
		return { error: text.slice(0, budget) };
	}
	let parsed: unknown;
	try {
		parsed = extJsonParse(text) as unknown;
	} catch {
		parsed = text;
	}
	const serialized = extJsonStringify(parsed);
	if (serialized.length <= budget) return parsed;
	return `${serialized.slice(0, budget)}…[troncato — i dati continuano, restringi la ricerca]`;
}
