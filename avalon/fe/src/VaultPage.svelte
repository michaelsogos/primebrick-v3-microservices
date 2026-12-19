<script lang="ts">
	/**
	 * VaultPage — slice-1 crypto-spine scaffolding (NOT the ratified explorer
	 * UX — that lands with the surface slices). This page exists to prove the
	 * cryptographic spine end-to-end on the real stack: activation, dual
	 * unlock shape, entry CRUD, binary lock — every byte of content sealed
	 * and unsealed inside this browser, never elsewhere.
	 *
	 * Binary states (ratified U4): inside you are inside, outside you are at
	 * the unlock screen. Lock mid-work → the modal over context: re-unlock
	 * resumes exactly where you were (open detail restored by uuid — a uuid
	 * is not a secret). No countdown anywhere.
	 */
	import type { ModulePageHost } from '@primebrick/ui';
	import { extJsonStringify, extJsonParse } from '@primebrick/ui';
	import { onMount, onDestroy } from 'svelte';
	import {
		buildActivation,
		unlockWithPassword,
		sealEntry,
		openEntry,
		type EntryDocument,
	} from './vault-crypto';
	import { createVaultSession } from './vault-session';
	import { enrollPasskey, unlockWithPasskey } from './vault-passkey';

	let { ctx }: { ctx: ModulePageHost } = $props();

	type EntryRow = {
		uuid: string;
		entry_type: string;
		ciphertext: string;
		cek_envelope: string;
		entry_revision: number;
	};

	type DecryptedEntry = { row: EntryRow; doc: EntryDocument } | { row: EntryRow; integrityError: true };

	// ── phase machine: loading → activation | locked | unlocked ─────────────
	let phase = $state<'loading' | 'activation' | 'locked' | 'unlocked'>('loading');
	let keyMaterial = $state<Record<string, unknown> | null>(null);
	let entries = $state<DecryptedEntry[]>([]);
	let openedEntry = $state<(DecryptedEntry & { doc?: EntryDocument }) | null>(null);
	let unlockError = $state(false);
	let busy = $state(false);
	let reveal = $state(false);
	let editing = $state(false);
	let confirmingDelete = $state(false);
	let passkeyEnrolling = $state(false);
	let passkeyStepupPassword = $state('');
	let passkeyError = $state('');

	// form fields
	let masterPassword = $state('');
	let masterConfirm = $state('');
	let unlockPassword = $state('');
	let formService = $state('');
	let formUsername = $state('');
	let formPassword = $state('');
	let formNotes = $state('');

	const session = createVaultSession(() => {
		// auto-lock fired — same binary transition as the manual gesture
		applyLockVisuals();
	});

	function applyLockVisuals() {
		reveal = false;
		editing = false;
		confirmingDelete = false;
		// context preservation: openEntryUuid survives in session state — the
		// MODAL (not the full screen) appears when there was a living context
		phase = 'locked';
	}

	async function api(path: string, init?: RequestInit): Promise<any> {
		const res = await ctx.api(path, init);
		if (!res.ok) throw new Error(`HTTP ${res.status} on ${path}`);
		const text = await res.text();
		return text ? extJsonParse(text) : null;
	}

	function post(body: unknown): RequestInit {
		return { method: 'POST', headers: { 'content-type': 'application/json' }, body: extJsonStringify(body) };
	}

	async function fetchKeyMaterial() {
		const res = await api('/api/v1/actions/vault_key_material');
		keyMaterial = res?.key_material ?? null;
		const lockSeconds = Number((keyMaterial as Record<string, unknown> | null)?.lock_timeout_seconds);
		if (Number.isFinite(lockSeconds) && lockSeconds > 0) session.setAutoLockMs(lockSeconds * 1000);
		return keyMaterial;
	}

	async function loadKeyMaterial() {
		const km = await fetchKeyMaterial();
		phase = km ? 'locked' : 'activation';
	}

	async function decryptAll(rows: EntryRow[]) {
		const uk = session.state.uk;
		if (!uk) return;
		const out: DecryptedEntry[] = [];
		for (const row of rows) {
			try {
				const { doc, cek } = await openEntry(uk, row);
				session.state.cekCache.set(row.uuid, cek);
				out.push({ row, doc });
			} catch {
				out.push({ row, integrityError: true });
			}
		}
		entries = out;
	}

	async function refreshEntries() {
		const res = await api('/api/v1/actions/vault_entries_list');
		await decryptAll(res?.entries ?? []);
	}

	// ── activation ───────────────────────────────────────────────────────────
	async function submitActivation() {
		if (!masterPassword || masterPassword !== masterConfirm) return;
		busy = true;
		try {
			const material = await buildActivation(masterPassword);
			await api('/api/v1/actions/vault_activate', post({
				argon2_salt: material.argon2_salt,
				argon2_params: material.argon2_params,
				password_envelope: material.password_envelope,
				rsa_pubkey: material.rsa_pubkey,
				rsa_privkey_envelope: material.rsa_privkey_envelope,
			}));
			session.unlock(material.uk);
			masterPassword = '';
			masterConfirm = '';
			phase = 'unlocked';
			await fetchKeyMaterial();
			await refreshEntries();
		} finally {
			busy = false;
		}
	}

	// ── unlock ───────────────────────────────────────────────────────────────
	async function submitUnlock() {
		if (!unlockPassword || !keyMaterial) return;
		busy = true;
		unlockError = false;
		try {
			const uk = await unlockWithPassword(unlockPassword, keyMaterial as never);
			session.unlock(uk);
			unlockPassword = '';
			phase = 'unlocked';
			await refreshEntries();
			// resume exactly where you were (modal-over-context contract)
			const resumeUuid = session.state.openEntryUuid;
			if (resumeUuid) {
				const found = entries.find((e) => e.row.uuid === resumeUuid);
				if (found) openEntryDetail(found);
			}
		} catch {
			// AEAD unwrap failure IS the wrong-password answer — local math,
			// zero server involvement (the server is not an oracle)
			unlockError = true;
		} finally {
			busy = false;
		}
	}

	function lock() {
		session.lock();
		applyLockVisuals();
	}

	// ── passkey — additive unlock factor (enrollment is a step-up ceremony) ──
	function hasEnrolledPasskeys(): boolean {
		const envs = (keyMaterial as { passkey_envelopes?: unknown[] } | null)?.passkey_envelopes;
		return Array.isArray(envs) && envs.length > 0;
	}

	async function submitUnlockPasskey() {
		if (!keyMaterial) return;
		busy = true;
		unlockError = false;
		passkeyError = '';
		try {
			const uk = await unlockWithPasskey(keyMaterial as never);
			session.unlock(uk);
			phase = 'unlocked';
			await refreshEntries();
			const resumeUuid = session.state.openEntryUuid;
			if (resumeUuid) {
				const found = entries.find((e) => e.row.uuid === resumeUuid);
				if (found) openEntryDetail(found);
			}
		} catch (err) {
			// same binary answer as a wrong password — the failure is local math;
			// the message distinguishes only a NON-PRF-capable authenticator
			passkeyError = err instanceof Error ? err.message : 'passkey unlock failed';
			unlockError = true;
		} finally {
			busy = false;
		}
	}

	async function submitPasskeyEnroll() {
		if (!passkeyStepupPassword || !keyMaterial) return;
		busy = true;
		passkeyError = '';
		try {
			// step-up: master password re-proven locally — uk bytes exist exactly
			// once inside enrollPasskey and are zeroized before it returns
			const enrolled = await enrollPasskey(passkeyStepupPassword, keyMaterial as never);
			await api('/api/v1/actions/vault_passkey_enroll', post({
				credential_id: enrolled.credential_id,
				envelope: enrolled.envelope,
			}));
			passkeyStepupPassword = '';
			passkeyEnrolling = false;
			// refresh the material (enrolled envelopes list) WITHOUT touching the
			// phase machine — the user is already unlocked; loadKeyMaterial would
			// reset phase to 'locked' and kick them out of their open vault.
			await fetchKeyMaterial();
		} catch (err) {
			passkeyError = err instanceof Error ? err.message : 'enrollment failed';
		} finally {
			busy = false;
		}
	}

	// ── entries CRUD ─────────────────────────────────────────────────────────
	function blankForm() {
		formService = '';
		formUsername = '';
		formPassword = '';
		formNotes = '';
		editing = false;
		confirmingDelete = false;
		openedEntry = null;
		session.state.openEntryUuid = null;
	}

	function startCreate() {
		blankForm();
		openedEntry = { row: { uuid: '', entry_type: 'login', ciphertext: '', cek_envelope: '', entry_revision: 0 }, doc: { service: '', username: '', password: '', notes: '' } };
		editing = true;
	}

	function openEntryDetail(entry: DecryptedEntry) {
		openedEntry = entry;
		session.state.openEntryUuid = entry.row.uuid;
		reveal = false;
		editing = false;
		confirmingDelete = false;
		if ('doc' in entry && entry.doc) {
			formService = entry.doc.service;
			formUsername = entry.doc.username;
			formPassword = entry.doc.password;
			formNotes = entry.doc.notes;
		}
	}

	async function saveEntry() {
		const uk = session.state.uk;
		if (!uk || !openedEntry) return;
		busy = true;
		try {
			const doc: EntryDocument = {
				service: formService,
				username: formUsername,
				password: formPassword,
				notes: formNotes,
			};
			const sealed = await sealEntry(uk, doc);
			const sealed_body = { entry_type: 'login', ciphertext: sealed.ciphertext, cek_envelope: sealed.cek_envelope };
			if (openedEntry.row.uuid) {
				await api('/api/v1/actions/vault_entries_update', post({ uuid: openedEntry.row.uuid, ...sealed_body }));
			} else {
				await api('/api/v1/actions/vault_entries_create', post(sealed_body));
			}
			editing = false;
			await refreshEntries();
			// reopen the detail on the saved entry
			const savedUuid = openedEntry.row.uuid || entries[entries.length - 1]?.row.uuid;
			if (openedEntry.row.uuid) {
				const found = entries.find((e) => e.row.uuid === openedEntry?.row.uuid);
				if (found) openEntryDetail(found);
			} else {
				openedEntry = null;
			}
			void savedUuid;
		} finally {
			busy = false;
		}
	}

	async function deleteEntry() {
		if (!openedEntry?.row.uuid) return;
		await api('/api/v1/actions/vault_entries_delete', post({ uuid: openedEntry.row.uuid }));
		confirmingDelete = false;
		openedEntry = null;
		session.state.openEntryUuid = null;
		await refreshEntries();
	}

	onMount(async () => {
		await loadKeyMaterial();
	});

	onDestroy(() => {
		session.destroy();
	});
</script>

<!-- vault-surface activity boundary — clicks/keys inside reset the lock
     timer (vault-only activity counts, ratified Q7) -->
<!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
<div class="flex h-full flex-col p-6" data-testid="vault-page" onclick={() => session.touch()} onkeydown={() => session.touch()}>

	{#if phase === 'loading'}
		<div class="text-sm text-muted-foreground">vault…</div>

	{:else if phase === 'activation'}
		<!-- ══ ACTIVATION — first access ceremony ══ -->
		<div class="mx-auto flex w-full max-w-md flex-col gap-4" data-testid="vault-activation">
			<h1 class="text-xl font-semibold">Attiva il tuo vault</h1>
			<p class="text-sm text-muted-foreground">
				Scegli la master password del vault. Non è la password della piattaforma e non lascia
				mai questo browser in chiaro: il server conserva solo materiale cifrato che non può aprire.
			</p>
			<input data-testid="vault-master-password-input" type="password" placeholder="master password"
				class="rounded-md border px-3 py-2 text-sm" bind:value={masterPassword} />
			<input data-testid="vault-master-password-confirm" type="password" placeholder="conferma master password"
				class="rounded-md border px-3 py-2 text-sm" bind:value={masterConfirm} />
			<button data-testid="vault-activation-submit" class="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
				disabled={busy || !masterPassword || masterPassword !== masterConfirm}
				onclick={submitActivation}>
				{busy ? 'generazione chiavi…' : 'attiva il vault'}
			</button>
		</div>

	{:else}
		<div class="relative flex h-full flex-col">
			{#if phase === 'unlocked'}
				<!-- ══ UNLOCKED SPACE ══ -->
				<div class="flex h-full gap-6" data-testid="vault-unlocked-space">
					<div class="flex w-80 shrink-0 flex-col gap-3" data-testid="vault-entry-list">
						<div class="flex items-center justify-between">
							<h1 class="text-lg font-semibold">Vault personale</h1>
							<button data-testid="vault-lock" class="rounded-md border px-3 py-1 text-xs" onclick={lock}>blocca</button>
						</div>
						<button data-testid="vault-entry-create" class="rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground" onclick={startCreate}>
							+ nuova entry
						</button>
						{#if passkeyEnrolling}
							<div class="flex flex-col gap-2 rounded-md border p-3" data-testid="vault-passkey-enroll-form">
								<div class="text-xs text-muted-foreground">
									Registra una passkey come metodo di sblocco aggiuntivo. Per sicurezza serve di nuovo la master password:
									la chiave del vault viene riavvolta per la passkey dentro questo browser e mai altrove.
								</div>
								<input data-testid="vault-passkey-stepup-password" type="password" placeholder="master password"
									class="rounded-md border px-3 py-2 text-sm" bind:value={passkeyStepupPassword} />
								<div class="flex gap-2">
									<button data-testid="vault-passkey-enroll-submit" class="rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground disabled:opacity-50"
										disabled={busy || !passkeyStepupPassword} onclick={submitPasskeyEnroll}>
										{busy ? 'cerimonia passkey…' : 'registra'}
									</button>
									<button data-testid="vault-passkey-enroll-cancel" class="rounded-md border px-3 py-1.5 text-xs"
										onclick={() => { passkeyEnrolling = false; passkeyStepupPassword = ''; passkeyError = ''; }}>
										annulla
									</button>
								</div>
								{#if passkeyError}
									<div class="text-xs text-destructive" data-testid="vault-passkey-enroll-error">{passkeyError}</div>
								{/if}
							</div>
						{:else}
							<button data-testid="vault-passkey-enroll" class="rounded-md border px-3 py-2 text-xs" onclick={() => (passkeyEnrolling = true)}>
								registra passkey
							</button>
						{/if}
						<div class="flex flex-col gap-1">
							{#each entries as entry (entry.row.uuid)}
								{#if 'integrityError' in entry}
									<div class="rounded-md border border-destructive/40 px-3 py-2 text-xs text-destructive" data-testid="vault-entry-integrity-error">
										integrità violata — entry rifiutata
									</div>
								{:else}
									<button class="rounded-md border px-3 py-2 text-left text-sm hover:bg-muted/50"
										data-testid="vault-entry-row"
										onclick={() => openEntryDetail(entry)}>
										{entry.doc?.service}
									</button>
								{/if}
							{/each}
						</div>
					</div>

					{#if openedEntry}
						<!-- ══ DETAIL / FORM ══ -->
						<div class="flex min-w-0 flex-1 flex-col gap-3 rounded-md border p-4" data-testid="vault-entry-detail">
							{#if editing}
								<input data-testid="vault-entry-service" class="rounded-md border px-3 py-2 text-sm" placeholder="servizio" bind:value={formService} />
								<input data-testid="vault-entry-username" class="rounded-md border px-3 py-2 text-sm" placeholder="username" bind:value={formUsername} />
								<input data-testid="vault-entry-password" class="rounded-md border px-3 py-2 text-sm" placeholder="password" bind:value={formPassword} />
								<textarea data-testid="vault-entry-notes" class="rounded-md border px-3 py-2 text-sm" placeholder="note" bind:value={formNotes}></textarea>
								<div class="flex gap-2">
									<button data-testid="vault-entry-save" class="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50" disabled={busy || !formService} onclick={saveEntry}>salva</button>
								</div>
							{:else if 'doc' in openedEntry && openedEntry.doc}
								<h2 class="text-base font-semibold">{openedEntry.doc.service}</h2>
								<div class="text-sm">utente: {openedEntry.doc.username}</div>
								<div class="flex items-center gap-2 text-sm">
									<span>password: {reveal ? openedEntry.doc.password : '••••••••••'}</span>
									<button data-testid="vault-entry-reveal" class="rounded-md border px-2 py-0.5 text-xs" onclick={() => (reveal = !reveal)}>
										{reveal ? 'nascondi' : 'rivela'}
									</button>
								</div>
								<div class="text-sm whitespace-pre-wrap">{openedEntry.doc.notes}</div>
								<div class="mt-2 flex gap-2">
									<button data-testid="vault-entry-edit" class="rounded-md border px-3 py-1 text-xs" onclick={() => (editing = true)}>modifica</button>
									{#if confirmingDelete}
										<button data-testid="vault-entry-delete-confirm" class="rounded-md bg-destructive px-3 py-1 text-xs text-destructive-foreground" onclick={deleteEntry}>conferma eliminazione</button>
									{:else}
										<button data-testid="vault-entry-delete" class="rounded-md border border-destructive/40 px-3 py-1 text-xs text-destructive" onclick={() => (confirmingDelete = true)}>elimina</button>
									{/if}
								</div>
							{/if}
						</div>
					{/if}
				</div>
			{/if}

			{#if phase === 'locked'}
				<!-- ══ LOCKED — modal over context when there was one (U1+U4),
				     full screen on cold entry ══ -->
				{#if session.state.hadUnlockedContext}
					<div class="absolute inset-0 z-10 flex items-center justify-center bg-background/80 backdrop-blur-sm" data-testid="vault-unlock-modal">
						{@render unlockForm()}
					</div>
				{:else}
					<div class="flex h-full items-center justify-center" data-testid="vault-unlock-screen">
						{@render unlockForm()}
					</div>
				{/if}
			{/if}
		</div>
	{/if}
</div>

{#snippet unlockForm()}
	<div class="flex w-full max-w-sm flex-col gap-3 rounded-md border bg-background p-6 shadow-lg">
		<h1 class="text-lg font-semibold">Sblocca il vault</h1>
		<input data-testid="vault-unlock-password-input" type="password" placeholder="master password"
			class="rounded-md border px-3 py-2 text-sm" bind:value={unlockPassword}
			onkeydown={(e) => e.key === 'Enter' && submitUnlock()} />
		{#if unlockError}
			<div class="text-xs text-destructive" data-testid="vault-unlock-error">password non valida</div>
		{/if}
		<button data-testid="vault-unlock-submit" class="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
			disabled={busy || !unlockPassword} onclick={submitUnlock}>
			{busy ? 'sblocco…' : 'sblocca'}
		</button>
		{#if hasEnrolledPasskeys()}
			<button data-testid="vault-unlock-passkey" class="rounded-md border px-4 py-2 text-sm disabled:opacity-50"
				disabled={busy} onclick={submitUnlockPasskey}>
				sblocca con passkey
			</button>
		{/if}
		{#if passkeyError}
			<div class="text-xs text-destructive" data-testid="vault-passkey-error">{passkeyError}</div>
		{/if}
	</div>
{/snippet}
