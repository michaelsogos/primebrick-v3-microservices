/**
 * agentic-layout — the pure state machine of the agentic page layout (L0).
 *
 * Two modes, one flip:
 *  - `conversation`: sessions list inline left + chat dominant right
 *  - `lavagna`: canvas dominant center + chat compressed right, sessions
 *    fully hidden — the FAB opens them as a temporary overlay (AE-D4)
 *
 * Each mode remembers its own split — resizing one never disturbs the other.
 * The machine is pure/logic-only: DOM wiring lives in AgenticPage.svelte,
 * persistence is serialized snake_case JSON in localStorage. All functions
 * are immutable transformations — the composable thin-shell owns reactivity.
 */

import { extJsonStringify, extJsonParse } from '@primebrick/core';

export type AgenticLayoutMode = 'conversation' | 'lavagna';

export interface AgenticLayoutState {
	mode: AgenticLayoutMode;
	/** [sessions, chat] percentages for conversation mode — sum 100 */
	conversationSizes: number[];
	/** [lavagna, chat] percentages for lavagna mode — sum 100 */
	lavagnaSizes: number[];
	/** FAB-opened sessions overlay — transient, meaningful only in lavagna mode */
	sessionsOverlayOpen: boolean;
}

/** Defaults: explorer-like narrow sessions pane in conversation mode,
 *  dominant canvas in lavagna mode. User-resizable at runtime — these are
 *  first-open proportions, never constraints. */
const DEFAULT_CONVERSATION_SIZES = [25, 75];
const DEFAULT_LAVAGNA_SIZES = [70, 30];

export function createAgenticLayout(): AgenticLayoutState {
	return {
		mode: 'conversation',
		conversationSizes: [...DEFAULT_CONVERSATION_SIZES],
		lavagnaSizes: [...DEFAULT_LAVAGNA_SIZES],
		sessionsOverlayOpen: false,
	};
}

/** The layout inversion. Always closes the sessions overlay — floating state
 *  never survives the flip (in conversation mode the panel is inline again). */
export function flipMode(state: AgenticLayoutState): AgenticLayoutState {
	return {
		...state,
		mode: state.mode === 'conversation' ? 'lavagna' : 'conversation',
		sessionsOverlayOpen: false,
	};
}

/** Idempotent canvas opening — the wire-driven `open_canvas` tool semantic:
 *  asking for an already-open canvas is a no-op truth, never a flip back.
 *  Distinct from flipMode, which is the user's toggle gesture. */
export function openLavagnaMode(state: AgenticLayoutState): AgenticLayoutState {
	if (state.mode === 'lavagna') return state;
	return { ...state, mode: 'lavagna', sessionsOverlayOpen: false };
}

function validateSizes(sizes: number[]): void {
	if (sizes.length !== 2) throw new Error('agentic-layout: exactly two panes per mode');
	if (!sizes.every((v) => Number.isFinite(v) && v > 0)) {
		throw new Error('agentic-layout: pane sizes must be positive — zero-width is not a valid user state');
	}
	const total = sizes[0]! + sizes[1]!;
	if (Math.abs(total - 100) > 0.5) throw new Error('agentic-layout: pane sizes must sum to 100');
}

export function setConversationSizes(state: AgenticLayoutState, sizes: number[]): AgenticLayoutState {
	validateSizes(sizes);
	return { ...state, conversationSizes: [...sizes] };
}

export function setLavagnaSizes(state: AgenticLayoutState, sizes: number[]): AgenticLayoutState {
	validateSizes(sizes);
	return { ...state, lavagnaSizes: [...sizes] };
}

export function openSessionsOverlay(state: AgenticLayoutState): AgenticLayoutState {
	return { ...state, sessionsOverlayOpen: true };
}

export function closeSessionsOverlay(state: AgenticLayoutState): AgenticLayoutState {
	return { ...state, sessionsOverlayOpen: false };
}

/** Persisted contract — snake_case storage shape. Versioned implicitly by
 *  strict validation on parse: foreign or stale shapes never apply. */
interface PersistedAgenticLayout {
	mode: AgenticLayoutMode;
	conversation_sizes: number[];
	lavagna_sizes: number[];
	sessions_overlay_open: boolean;
}

export function serializeAgenticLayout(state: AgenticLayoutState): string {
	const persisted: PersistedAgenticLayout = {
		mode: state.mode,
		conversation_sizes: state.conversationSizes,
		lavagna_sizes: state.lavagnaSizes,
		sessions_overlay_open: state.sessionsOverlayOpen,
	};
	return extJsonStringify(persisted);
}

/** Validate + normalize a persisted size pair in one pass. ext-json revives
 *  integer-valued numbers as bigint — layout percentages are small finite
 *  floats by domain, so the numeric conversion is lossless. Returns null on
 *  any contract violation; never mutates the input. */
function normalizePersistedSizes(value: unknown): number[] | null {
	if (!Array.isArray(value) || value.length !== 2) return null;
	if (!value.every((v) => (typeof v === 'number' && Number.isFinite(v)) || typeof v === 'bigint')) return null;
	const nums = (value as (number | bigint)[]).map((v) => Number(v));
	if (!nums.every((v) => v > 0)) return null;
	if (Math.abs(nums[0]! + nums[1]! - 100) > 0.5) return null;
	return nums;
}

/** Parse persisted layout with full validation: corrupt JSON, unknown modes,
 *  invalid or missing sizes all parse to null — the caller falls back to
 *  defaults. The overlay flag defaults to closed when absent (transient). */
export function parseAgenticLayout(json: string): AgenticLayoutState | null {
	let raw: unknown;
	try {
		raw = extJsonParse(json);
	} catch {
		return null;
	}
	if (typeof raw !== 'object' || raw === null) return null;
	const candidate = raw as Record<string, unknown>;
	if (candidate['mode'] !== 'conversation' && candidate['mode'] !== 'lavagna') return null;
	const conversationSizes = normalizePersistedSizes(candidate['conversation_sizes']);
	const lavagnaSizes = normalizePersistedSizes(candidate['lavagna_sizes']);
	if (!conversationSizes || !lavagnaSizes) return null;
	return {
		mode: candidate['mode'],
		conversationSizes,
		lavagnaSizes,
		sessionsOverlayOpen: candidate['sessions_overlay_open'] === true,
	};
}
