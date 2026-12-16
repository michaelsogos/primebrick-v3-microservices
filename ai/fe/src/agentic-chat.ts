/**
 * agentic-chat — pure message-list logic for the agentic page chat pane.
 *
 * L1.a scope: in-memory only. The durable transcript is a wire concern and
 * lands with the server round-trip in L1.b — nothing here pretends
 * persistence. Pure module (no svelte, no DOM) so the logic is unit-tested
 * in node; the composable wrapper stays a thin reactive shell.
 */

export type ChatRole = 'user' | 'assistant';

export interface ChatMessage {
	id: string;
	role: ChatRole;
	text: string;
}

export interface ChatState {
	messages: ChatMessage[];
}

export function create_chat_state(): ChatState {
	return { messages: [] };
}

let next_id = 1;

/**
 * Appends what the user typed as a user message. Returns null — nothing
 * appended — for empty or whitespace-only input: an accidental Enter must
 * never pollute the transcript. Text is stored trimmed; multi-line interior
 * content is preserved exactly as typed.
 */
export function append_user_message(state: ChatState, raw_text: string): ChatMessage | null {
	const text = raw_text.trim();
	if (!text) return null;
	const message: ChatMessage = { id: `m${next_id++}`, role: 'user', text };
	state.messages.push(message);
	return message;
}
