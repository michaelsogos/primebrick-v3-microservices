/**
 * RED spec — agentic wire normalization logic (L1.b).
 *
 * The composer connects to the real wire: POST /api/v1/ai/chat answers an
 * SSE stream of events. This module owns the two correctness-critical
 * normalizations, pure and node-testable:
 *
 *   1. SSE frame extraction — events are separated by blank lines and MAY
 *      split anywhere across network chunks (multi-byte characters included,
 *      handled by the caller's streaming TextDecoder). A partial frame must
 *      never be parsed, a completed one never delayed.
 *
 *   2. wire event → message-model reduction — the stream dialect
 *      (text-delta / finish / error / future tool events) reduces into the
 *      transcript model the chrome renders: the assistant bubble accumulates
 *      text as it streams, closes done on finish, and surfaces error truth
 *      on error — never silently.
 *
 * The chrome never reads the wire directly (cerebellum plan E11.1): this
 * layer is the only place the dialect is interpreted.
 */
import { describe, it, expect } from 'vitest';
import {
	create_sse_parser,
	create_stream_state,
	reduce_wire_event,
	type SseFrame,
	mcp_tools_from_catalog,
	unwrap_mcp_result,
	build_brain_system_prompt,
	BRAIN_TOOL_RESULT_BUDGET,
} from '../fe/src/agentic-wire.js';

function frame(event: string, data: unknown): SseFrame {
	return { event, data: JSON.stringify(data) };
}

describe('sse parser — frame extraction across chunk boundaries', () => {
	it('extracts a complete frame from a single chunk', () => {
		const parser = create_sse_parser();
		const frames = parser.feed('event: text-delta\ndata: {"text":"ciao"}\n\n');
		expect(frames).toHaveLength(1);
		expect(frames[0]).toEqual({ event: 'text-delta', data: '{"text":"ciao"}' });
	});

	it('never parses a partial frame — delivers it when the blank line arrives', () => {
		const parser = create_sse_parser();
		expect(parser.feed('event: text-delta\ndata: {"text":"ci')).toEqual([]);
		expect(parser.feed('ao"}\n\n')).toEqual([{ event: 'text-delta', data: '{"text":"ciao"}' }]);
	});

	it('extracts multiple frames packed in one chunk, in order', () => {
		const parser = create_sse_parser();
		const frames = parser.feed(
			'event: text-delta\ndata: {"text":"a"}\n\nevent: text-delta\ndata: {"text":"b"}\n\n',
		);
		expect(frames).toHaveLength(2);
		expect(frames[0].data).toBe('{"text":"a"}');
		expect(frames[1].data).toBe('{"text":"b"}');
	});

	it('joins multi-line data fields per the SSE spec', () => {
		const parser = create_sse_parser();
		const frames = parser.feed('event: x\ndata: prima\ndata: seconda\n\n');
		expect(frames).toHaveLength(1);
		expect(frames[0].data).toBe('prima\nseconda');
	});

	it('ignores comment lines and frames without data', () => {
		const parser = create_sse_parser();
		const frames = parser.feed(': keep-alive\n\nevent: text-delta\ndata: {"text":"x"}\n\n');
		expect(frames).toHaveLength(1);
		expect(frames[0].event).toBe('text-delta');
	});

	it('a frame splitting across three chunks assembles exactly once', () => {
		const parser = create_sse_parser();
		expect(parser.feed('event: fin')).toEqual([]);
		expect(parser.feed('ish\ndata: {"te')).toEqual([]);
		expect(parser.feed('xt":"fine"}\n\n')).toEqual([{ event: 'finish', data: '{"text":"fine"}' }]);
	});
});

describe('wire reduction — stream dialect → transcript model', () => {

	it('text-delta events accumulate the streaming text in order', () => {
		const state = create_stream_state();
		reduce_wire_event(state, frame('text-delta', { text: 'Buon' }));
		reduce_wire_event(state, frame('text-delta', { text: 'giorno' }));
		expect(state.streaming_text).toBe('Buongiorno');
		expect(state.status).toBe('streaming');
	});

	it('finish closes the stream done — the text stays whole', () => {
		const state = create_stream_state();
		reduce_wire_event(state, frame('text-delta', { text: 'risposta' }));
		reduce_wire_event(state, frame('finish', { text: 'risposta' }));
		expect(state.status).toBe('done');
		expect(state.streaming_text).toBe('risposta');
		expect(state.error).toBeNull();
	});

	it('error records the wire truth and marks the stream failed — never silent', () => {
		const state = create_stream_state();
		reduce_wire_event(state, frame('error', { message: 'No output generated' }));
		expect(state.status).toBe('error');
		expect(state.error).toBe('No output generated');
	});

	it('an error after partial text preserves what streamed — no disappearance', () => {
		const state = create_stream_state();
		reduce_wire_event(state, frame('text-delta', { text: 'metà rispo' }));
		reduce_wire_event(state, frame('error', { message: 'stream died' }));
		expect(state.status).toBe('error');
		expect(state.streaming_text).toBe('metà rispo');
	});

	it('unknown events stay transparent — one unrecognized frame never kills the turn', () => {
		const state = create_stream_state();
		reduce_wire_event(state, frame('reasoning-delta', { text: 'penso' }));
		reduce_wire_event(state, frame('source', { url: 'x' }));
		expect(state.status).toBe('streaming');
		expect(state.streaming_text).toBe('');
		expect(state.tool_parts).toEqual([]);
	});
});

/**
 * L1.c — tool events reduce into renderable tool parts. The wire dialect
 * (composite-route.ts:223-229) emits tool-call for every call, additionally
 * client-tool-call for caller-executed ones, tool-result only for
 * server-executed ones. The chrome renders parts — never raw wire.
 */
describe('reduce_wire_event — tool era (L1.c)', () => {
	it('a server tool-call reduces into a called tool part carrying the args', () => {
		const state = create_stream_state();
		reduce_wire_event(state, frame('tool-call', { tool: 'search_docs', args: { query: 'rbac' } }));
		expect(state.tool_parts).toHaveLength(1);
		expect(state.tool_parts[0]).toMatchObject({
			kind: 'server',
			tool: 'search_docs',
			state: 'called',
			args: { query: 'rbac' },
		});
	});

	it('tool-result resolves the pending part for the same tool — output preserved', () => {
		const state = create_stream_state();
		reduce_wire_event(state, frame('tool-call', { tool: 'search_docs', args: { query: 'rbac' } }));
		reduce_wire_event(state, frame('tool-result', { tool: 'search_docs', result: { results: [] } }));
		expect(state.tool_parts[0].state).toBe('result');
		expect(state.tool_parts[0].result).toEqual({ results: [] });
	});

	it('client-tool-call converts the pending part into a client part carrying the call id', () => {
		const state = create_stream_state();
		reduce_wire_event(state, frame('tool-call', { tool: 'open_canvas', args: {} }));
		reduce_wire_event(state, frame('client-tool-call', { tool_call_id: 'call_1', tool: 'open_canvas', args: {} }));
		expect(state.tool_parts).toHaveLength(1);
		expect(state.tool_parts[0]).toMatchObject({
			kind: 'client',
			tool: 'open_canvas',
			state: 'pending',
			tool_call_id: 'call_1',
		});
	});

	it('two pending client calls coexist — the queue is the wire truth, never collapsed', () => {
		const state = create_stream_state();
		reduce_wire_event(state, frame('tool-call', { tool: 'open_canvas', args: {} }));
		reduce_wire_event(state, frame('client-tool-call', { tool_call_id: 'c1', tool: 'open_canvas', args: {} }));
		reduce_wire_event(state, frame('tool-call', { tool: 'navigate', args: { route: '/x' } }));
		reduce_wire_event(state, frame('client-tool-call', { tool_call_id: 'c2', tool: 'navigate', args: { route: '/x' } }));
		expect(state.tool_parts).toHaveLength(2);
		expect(state.tool_parts[1]).toMatchObject({ tool_call_id: 'c2', tool: 'navigate', state: 'pending' });
	});

	it('text keeps accumulating alongside tool parts — interleaved turns never lose either', () => {
		const state = create_stream_state();
		reduce_wire_event(state, frame('text-delta', { text: 'apro ' }));
		reduce_wire_event(state, frame('tool-call', { tool: 'open_canvas', args: {} }));
		reduce_wire_event(state, frame('client-tool-call', { tool_call_id: 'c1', tool: 'open_canvas', args: {} }));
		reduce_wire_event(state, frame('text-delta', { text: 'la lavagna' }));
		expect(state.streaming_text).toBe('apro la lavagna');
		expect(state.tool_parts).toHaveLength(1);
	});

	it('a tool-result for an unknown tool is inert truth — never a phantom part', () => {
		const state = create_stream_state();
		reduce_wire_event(state, frame('tool-result', { tool: 'ghost', result: 1 }));
		expect(state.tool_parts).toEqual([]);
		expect(state.status).toBe('streaming');
	});
});

describe('mcp_tools_from_catalog — the brain never sees the whole platform catalog', () => {
	const catalog = [
		{ name: 'list_entities', description: 'List records', input_schema: { type: 'object', properties: { module: { type: 'string' } } }, read_only: true },
		{ name: 'create_entity', description: 'Create a record', input_schema: { type: 'object' }, read_only: false },
		{ name: 'manage_service', description: 'Manage services', input_schema: { type: 'object' }, read_only: false },
	];

	it('keeps exactly the allowlisted entries, in allowlist order', () => {
		const out = mcp_tools_from_catalog(catalog, ['list_entities']);
		expect(out).toHaveLength(1);
		expect(out[0].name).toBe('list_entities');
	});

	it('the read_only flag travels with the entry — the auto-execution contract depends on it', () => {
		const out = mcp_tools_from_catalog(catalog, ['list_entities']);
		expect(out[0].read_only).toBe(true);
	});

	it('an allowlisted name absent from the catalog degrades silently — never a phantom tool', () => {
		const out = mcp_tools_from_catalog(catalog, ['list_entities', 'ghost_tool']);
		expect(out).toHaveLength(1);
	});

	it('writes never leak even if the catalog grows them — the allowlist is the only door', () => {
		const out = mcp_tools_from_catalog(catalog, ['list_entities']);
		expect(out.find((t) => t.name === 'create_entity')).toBeUndefined();
	});
});

describe('unwrap_mcp_result — the brain reads payloads, never envelopes', () => {
	it('unwraps the JSON payload out of the MCP content blocks', () => {
		const payload = { content: [{ type: 'text', text: JSON.stringify({ modules: [{ module: 'crm' }] }) }] };
		expect(unwrap_mcp_result(payload)).toEqual({ modules: [{ module: 'crm' }] });
	});

	it('an isError envelope becomes the honest error output the brain must read', () => {
		const payload = { content: [{ type: 'text', text: 'RBAC denied' }], isError: true };
		expect(unwrap_mcp_result(payload)).toEqual({ error: 'RBAC denied' });
	});

	it('an empty response is an error truth, never a silent null', () => {
		expect(unwrap_mcp_result({ content: [] })).toEqual({ error: 'empty tool response' });
	});

	it('oversized payloads truncate within budget with the continuation marker', () => {
		const big = { rows: 'x'.repeat(BRAIN_TOOL_RESULT_BUDGET + 500) };
		const payload = { content: [{ type: 'text', text: JSON.stringify(big) }] };
		const out = unwrap_mcp_result(payload) as string;
		expect(typeof out).toBe('string');
		expect(out.length).toBeLessThan(BRAIN_TOOL_RESULT_BUDGET + 120);
		expect(out).toContain('troncato');
	});

	it('payloads within budget pass through structurally intact', () => {
		// extJsonParse semantics: integers surface as BigInt — the platform's
		// big-integer-safe JSON. The brain reads the serialized form anyway,
		// the structural shape is what matters.
		const payload = { content: [{ type: 'text', text: JSON.stringify({ rows: ['a', 'b'] }) }] };
		expect(unwrap_mcp_result(payload)).toEqual({ rows: ['a', 'b'] });
	});
});

describe('build_brain_system_prompt — the compressed catalog carries argument meaning', () => {
	it('per-argument descriptions from zod-derived schemas reach the prompt', () => {
		const prompt = build_brain_system_prompt([{
			name: 'list_entities',
			description: 'List records',
			input_schema: { type: 'object', properties: { module: { type: 'string', description: 'the module key' } } },
		}]);
		expect(prompt).toContain('the module key');
	});

	it('arguments without description compress to the bare type — no noise', () => {
		const prompt = build_brain_system_prompt([{
			name: 'open_canvas',
			description: 'Open the canvas',
			input_schema: { type: 'object', properties: {} },
		}]);
		expect(prompt).toContain('open_canvas');
	});
});

