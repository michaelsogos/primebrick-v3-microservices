/**
 * vault-session — the unlocked-state store of the vault page. Binary states
 * (ratified U4): either you are inside — fully — or you are at the unlock
 * screen. No countdown, no middle ground.
 *
 * What lives here when unlocked: the user key as a NON-EXTRACTABLE
 * CryptoKey (no key bytes exist in readable memory at rest), the CEK cache
 * per entry (same posture), and the UI resume context (which entry detail
 * was open — a uuid is not a secret). `lock()` drops every reference and
 * leaves the UI context only: re-unlocking resumes exactly where you were
 * (ratified U1+U4 — the modal over context).
 *
 * Inactivity timer: measured on VAULT activity only (ratified Q7) — mouse/
 * keyboard events inside the vault page surface reset it; the rest of the
 * platform neither resets it nor is affected. Default 5 minutes.
 */

export interface VaultSessionState {
	uk: CryptoKey | null;
	cekCache: Map<string, CryptoKey>;
	openEntryUuid: string | null;
	hadUnlockedContext: boolean;
	locked: boolean;
}

const DEFAULT_AUTO_LOCK_MS = 5 * 60 * 1000;

export function createVaultSession(onAutoLock: () => void) {
	const state: VaultSessionState = {
		uk: null,
		cekCache: new Map(),
		openEntryUuid: null,
		hadUnlockedContext: false,
		locked: true,
	};

	let timer: ReturnType<typeof setTimeout> | null = null;
	let autoLockMs = DEFAULT_AUTO_LOCK_MS;

	/** Runtime-configurable lock delay — the server serves lock_timeout_seconds
	 *  inside the unlock material (config entry, doctrine: runtime config never
	 *  in env). Applied live: the armed timer re-arms with the new delay. */
	function setAutoLockMs(ms: number) {
		if (!Number.isFinite(ms) || ms <= 0) return;
		autoLockMs = ms;
		if (!state.locked) armTimer();
	}

	function armTimer() {
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => {
			lock();
			onAutoLock();
		}, autoLockMs);
	}

	function unlock(uk: CryptoKey) {
		state.uk = uk;
		state.cekCache = new Map();
		state.locked = false;
		state.hadUnlockedContext = true;
		armTimer();
	}

	function lock() {
		// CryptoKeys are non-extractable — dropping references IS the wipe:
		// no readable key bytes exist anywhere to scrub.
		state.uk = null;
		state.cekCache = new Map();
		state.locked = true;
		if (timer) clearTimeout(timer);
		timer = null;
	}

	/** Vault-surface activity — the ONLY thing that resets the timer (Q7). */
	function touch() {
		if (!state.locked) armTimer();
	}

	function destroy() {
		lock();
	}

	return { state, unlock, lock, touch, destroy, setAutoLockMs };
}

export type VaultSession = ReturnType<typeof createVaultSession>;
