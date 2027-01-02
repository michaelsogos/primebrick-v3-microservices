/**
 * scan-state machine — the statistical graduation physics of the scan engine.
 *
 * Ratified design (2027-01-04): floor + true-zero BOTH, each in its own case.
 * - true-zero only for declared/signed truth: protection (the value physically
 *   leaves the event stream) or exemption (author opt-out / operator exempt).
 *   These are the three absorbing terminal states.
 * - statistical floor for everything never declared: the scan rate decays
 *   with consecutive clean scans but NEVER reaches zero — a violator cannot
 *   know which writes get read, so a sustained violation cannot hide.
 *
 * Constants are code with rationale, NEVER admin configuration (ratified:
 * no business knobs, uniformity is the platform law — the chancellor
 * failure-budget is the affine precedent).
 *
 * Sampling is stateless: hash(uuid) % rate — deterministic per event, no
 * fragile counters, correct under any replica count.
 */

/** The floor: one scan in 128 at maximum graduation. Cost residual is
 *  negligible; blindness never becomes total. */
export const SCAN_RATE_FLOOR = 128;

/** Consecutive clean scans per graduation level. At level n the rate is
 *  2^n: 64 clean scans to reach 1/2, 128 more to reach 1/4, and so on —
 *  each level demands as much clean evidence as all previous levels
 *  combined in scanned terms. */
export const CLEAN_SCANS_PER_LEVEL = 64;

export type ScanStatus =
  | "watching"
  | "trusted_clean"
  | "confirmed_sensitive"
  | "resolved_protected"
  | "resolved_optout"
  | "resolved_exempt";

export interface ScanState {
  status: ScanStatus;
  /** scan one event in scan_rate — 1 = every write, 128 = the floor */
  scan_rate: number;
  consecutive_clean: number;
  writes_seen: number;
  hits: number;
}

const TERMINAL: readonly ScanStatus[] = ["resolved_protected", "resolved_optout", "resolved_exempt"];

export function transitionScanState(state: ScanState, outcome: { hit: boolean }): ScanState {
  if (TERMINAL.includes(state.status)) {
    // absorbing — declared truth never re-opens from scan traffic
    return state;
  }

  const next: ScanState = { ...state, writes_seen: state.writes_seen + 1 };

  if (outcome.hit) {
    // hysteresis: ONE hit, at any graduation level, resets everything —
    // full scan, confirmed, zero streak. The violator cannot know which
    // writes are read, and one read is enough.
    next.status = "confirmed_sensitive";
    next.scan_rate = 1;
    next.consecutive_clean = 0;
    next.hits = state.hits + 1;
    return next;
  }

  next.consecutive_clean = state.consecutive_clean + 1;

  if (state.status === "confirmed_sensitive") {
    // ratified: an unprotected sensitive field is evaluated on EVERY write,
    // forever — the price of truth. No graduation while unresolved.
    next.scan_rate = 1;
    return next;
  }

  // watching / trusted_clean — statistical graduation
  const level = Math.floor(next.consecutive_clean / CLEAN_SCANS_PER_LEVEL);
  const rate = Math.min(SCAN_RATE_FLOOR, Math.max(1, 2 ** level));
  next.scan_rate = rate;
  if (rate > 1) {
    next.status = "trusted_clean";
  }
  return next;
}

/** FNV-1a 32-bit — a stable string hash: same input, same digest, in every
 *  process and every replica, forever. The sampling decision must never
 *  depend on process-local state. */
function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Stateless deterministic sampling: the event uuid itself decides.
 *  Rate 1 scans everything; rate n scans the events whose uuid hash falls
 *  in the n-th partition — stable per uuid, so the same row is consistently
 *  in or out at a given rate. */
export function shouldScan(uuid: string, rate: number): boolean {
  if (rate <= 1) return true;
  return fnv1a(uuid) % rate === 0;
}
