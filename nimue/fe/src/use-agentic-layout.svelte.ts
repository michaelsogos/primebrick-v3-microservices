/**
 * useAgenticLayout — the reactive thin shell over the pure layout machine
 * (`agentic-layout.ts`). Owns exactly two things the machine must not:
 * reactivity (`$state`) and localStorage persistence. Every behavioral
 * decision stays in the pure module; this shell is mutation + persistence
 * plumbing only, per the composable exposure pattern.
 *
 * Live drag sizes are NOT piped through here — the page keeps transient
 * drag state locally and commits once at drag end (pointerup / keyboard
 * step), which is also the single persistence point. One write path,
 * no per-frame storage churn.
 */
import type { DeepReadonly } from '@primebrick/ui';
import {
	createAgenticLayout,
	flipMode,
	openLavagnaMode,
	openSessionsOverlay,
	closeSessionsOverlay,
	setConversationSizes,
	setLavagnaSizes,
	serializeAgenticLayout,
	parseAgenticLayout,
	type AgenticLayoutState,
} from './agentic-layout.js';

const STORAGE_KEY = 'primebrick.nimue.agentic-layout.v1';

function loadInitial(): AgenticLayoutState {
	if (typeof localStorage === 'undefined') return createAgenticLayout();
	const raw = localStorage.getItem(STORAGE_KEY);
	if (!raw) return createAgenticLayout();
	return parseAgenticLayout(raw) ?? createAgenticLayout();
}

export function useAgenticLayout() {
	const _state = $state<AgenticLayoutState>(loadInitial());

	function apply(next: AgenticLayoutState): void {
		Object.assign(_state, next);
		try {
			localStorage.setItem(STORAGE_KEY, serializeAgenticLayout(_state));
		} catch {
			// storage full or denied — layout still works for the session
		}
	}

	return {
		get state(): DeepReadonly<AgenticLayoutState> {
			return _state;
		},
		flip(): void {
			apply(flipMode(_state));
		},
		open_lavagna(): void {
			apply(openLavagnaMode(_state));
		},
		open_overlay(): void {
			apply(openSessionsOverlay(_state));
		},
		close_overlay(): void {
			apply(closeSessionsOverlay(_state));
		},
		commit_conversation_sizes(sizes: number[]): void {
			apply(setConversationSizes(_state, sizes));
		},
		commit_lavagna_sizes(sizes: number[]): void {
			apply(setLavagnaSizes(_state, sizes));
		},
	};
}
