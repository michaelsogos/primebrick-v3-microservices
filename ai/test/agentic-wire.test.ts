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
