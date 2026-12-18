/**
 * brain-dialect — the pure builders of the L1-brain-tools slice, pinned.
 *
 * The system prompt is the bench science rendered dynamic: the catalog is
 * exactly the declared tools (never more — the enum makes hallucinated
 * tool names physically unscoreable), the contract is stated literally,
 * and the feedback envelope is promised in the same shape the loop
 * delivers. A mismatch between promise and delivery is a behavioral bug
 * the model cannot defend against — these tests pin their coherence.
 */
import { describe, it, expect } from 'vitest';
import {
	build_brain_system_prompt,
	build_brain_constraint_schema,
	brain_tool_result_envelope,
	brain_render_tool_entry,
} from '../fe/src/agentic-wire.js';

const OPEN_CANVAS = {
	name: 'open_canvas',
	description: 'Open the canvas (lavagna) beside the conversation.',
	input_schema: { type: 'object', properties: {}, additionalProperties: false },
};

const SEARCH = {
	name: 'search_customers',
	description: 'cerca clienti per nome',
	input_schema: {
		type: 'object',
		properties: { query: { type: 'string' }, limit: { type: 'number' } },
		additionalProperties: false,
	},
};

describe('build_brain_system_prompt', () => {
	it('declares exactly the given catalog in the Italian dialect', () => {
		const prompt = build_brain_system_prompt([OPEN_CANVAS]);
		expect(prompt).toContain('open_canvas');
		expect(prompt).toContain('Sei un assistente aziendale');
		expect(prompt).toContain('{"action":"call","tool":"<nome>","args":{...}}');
		expect(prompt).toContain('{"action":"respond","text":"');
	});

	it('promises the exact envelope shape the loop delivers', () => {
		const prompt = build_brain_system_prompt([OPEN_CANVAS]);
		// coherence contract: the promised envelope prefix matches what
		// brain_tool_result_envelope produces for any tool.
		expect(prompt).toContain('[risultato strumento "<nome>"]');
		const delivered = brain_tool_result_envelope('open_canvas', { opened: true });
		expect(delivered.startsWith('[risultato strumento "open_canvas"] ')).toBe(true);
	});

	it('renders tool arg types into the catalog', () => {
		const prompt = build_brain_system_prompt([SEARCH]);
		expect(prompt).toContain('"query":"string"');
		expect(prompt).toContain('"limit":"number"');
	});
});

describe('build_brain_constraint_schema', () => {
	it('is a strict single object — never a root composition', () => {
		const schema = build_brain_constraint_schema([OPEN_CANVAS]) as {
			type: string;
			properties: Record<string, unknown>;
			required: string[];
			additionalProperties: boolean;
		};
		expect(schema.type).toBe('object');
		expect(schema.required).toEqual(['action']);
		expect(schema.additionalProperties).toBe(false);
		expect(schema.properties).not.toHaveProperty('oneOf');
		expect(schema.properties).not.toHaveProperty('anyOf');
	});

	it('the tool enum is exactly the declared catalog', () => {
		const schema = build_brain_constraint_schema([OPEN_CANVAS, SEARCH]) as {
			properties: { tool: { enum: string[] } };
		};
		expect(schema.properties.tool.enum).toEqual(['open_canvas', 'search_customers']);
	});

	it('args properties are the union of every tool input', () => {
		const schema = build_brain_constraint_schema([OPEN_CANVAS, SEARCH]) as {
			properties: { args: { properties: Record<string, unknown>; additionalProperties: boolean } };
		};
		expect(Object.keys(schema.properties.args.properties)).toEqual(['query', 'limit']);
		expect(schema.properties.args.additionalProperties).toBe(false);
	});

	it('the action enum is the binary contract', () => {
		const schema = build_brain_constraint_schema([OPEN_CANVAS]) as {
			properties: { action: { enum: string[] } };
		};
		expect(schema.properties.action.enum).toEqual(['call', 'respond']);
	});
});

describe('brain_tool_result_envelope', () => {
	it('carries the output as json after the promised prefix', () => {
		expect(brain_tool_result_envelope('open_canvas', { opened: true })).toBe(
			'[risultato strumento "open_canvas"] {"opened":true}',
		);
	});

	it('null output renders explicitly — never the string undefined', () => {
		expect(brain_tool_result_envelope('open_canvas', null)).toBe(
			'[risultato strumento "open_canvas"] null',
		);
	});
});

describe('brain_render_tool_entry', () => {
	it('assistant tool-call entries become the constrained output shape', () => {
		const rendered = brain_render_tool_entry('assistant', [
			{ type: 'tool-call', toolCallId: 'x', toolName: 'open_canvas', input: {} },
		]);
		expect(rendered).toEqual({
			role: 'assistant',
			content: '{"action":"call","tool":"open_canvas","args":{}}',
		});
	});

	it('tool results become the user-role envelope', () => {
		const rendered = brain_render_tool_entry('tool', [
			{ type: 'tool-result', toolCallId: 'x', toolName: 'open_canvas', output: { type: 'json', value: { opened: true } } },
		]);
		expect(rendered).toEqual({
			role: 'user',
			content: '[risultato strumento "open_canvas"] {"opened":true}',
		});
	});

	it('plain text arrays render nothing — the text collapse owns them', () => {
		expect(brain_render_tool_entry('assistant', [{ type: 'text', text: 'ciao' }])).toBeNull();
	});

	it('non-array content renders nothing', () => {
		expect(brain_render_tool_entry('assistant', 'ciao')).toBeNull();
	});
});
