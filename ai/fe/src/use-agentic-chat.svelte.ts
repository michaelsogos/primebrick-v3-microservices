/**
 * use-agentic-chat — thin reactive shell over the pure agentic-chat logic.
 * L1.a: in-memory transcript only; the wire round-trip (L1.b) plugs into
 * send() without touching the pane markup.
 */
import {
	create_chat_state,
	append_user_message,
	type ChatMessage,
	type ChatState,
} from './agentic-chat.js';

export function useAgenticChat() {
	const state: ChatState = $state(create_chat_state());

	function send(raw_text: string): ChatMessage | null {
		return append_user_message(state, raw_text);
	}

	return {
		get messages() {
			return state.messages;
		},
		send,
	};
}
