/**
 * RED spec — agentic chat message-list logic (L1.a).
 *
 * End-user contract: what the user types becomes a user message in the
 * conversation, in order; empty/whitespace input never produces a message
 * (accidental Enter must not pollute the transcript); ids are unique so
 * rendering keys stay stable. In-memory only in L1.a — durable
 * persistence is a wire concern landing with the server round-trip.
 */
import { describe, it, expect } from 'vitest';
import {
	create_chat_state,
	append_user_message,
	type ChatMessage,
} from '../fe/src/agentic-chat.js';

describe('agentic chat — message list logic', () => {
	it('starts empty', () => {
		const state = create_chat_state();
		expect(state.messages).toEqual([]);
	});

	it('appends a user message with role, trimmed text and unique id', () => {
		const state = create_chat_state();
		const msg = append_user_message(state, '  ciao mondo  ');
		expect(msg).not.toBeNull();
		expect(msg!.role).toBe('user');
		expect(msg!.text).toBe('ciao mondo');
		expect(state.messages).toHaveLength(1);
		expect(state.messages[0]).toBe(msg);
	});

	it('rejects empty and whitespace-only input', () => {
		const state = create_chat_state();
		expect(append_user_message(state, '')).toBeNull();
		expect(append_user_message(state, '   \n\t  ')).toBeNull();
		expect(state.messages).toHaveLength(0);
	});

	it('preserves insertion order across multiple sends', () => {
		const state = create_chat_state();
		append_user_message(state, 'primo');
		append_user_message(state, 'secondo');
		append_user_message(state, 'terzo');
		expect(state.messages.map((m: ChatMessage) => m.text)).toEqual(['primo', 'secondo', 'terzo']);
	});

	it('generates unique ids', () => {
		const state = create_chat_state();
		const a = append_user_message(state, 'uno');
		const b = append_user_message(state, 'due');
		expect(a!.id).not.toBe(b!.id);
	});
});
