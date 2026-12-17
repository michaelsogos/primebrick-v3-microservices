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
	function frame(event: string, data: unknown): SseFrame {
		return { event, data: JSON.stringify(data) };
	}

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

	it('tool-era events are transparently ignored in L1.b — never crash the reduction', () => {
		const state = create_stream_state();
		reduce_wire_event(state, frame('tool-call', { tool: 'search_docs', args: {} }));
		reduce_wire_event(state, frame('client-tool-call', { tool_call_id: 'x', tool: 'navigate', args: {} }));
		expect(state.status).toBe('streaming');
		expect(state.streaming_text).toBe('');
	});
});
