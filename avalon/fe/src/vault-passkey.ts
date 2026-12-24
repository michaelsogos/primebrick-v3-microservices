/**
 * vault-passkey — passkey-PRF ceremonies for the zero-knowledge vault.
 *
 * Ratified architecture (plan 3.3/3.10): the ceremony is browser↔authenticator
 * ONLY — `navigator.credentials.get` with the prf extension, called by this
 * chunk on the platform's own RP origin. ZERO server machinery: the vault never
 * verifies assertion signatures because it never needs to — the PRF secret
 * extraction IS the possession proof, and the AEAD unwrap of the UK envelope
 * is the only test of correctness (the server is no oracle here either).
 *
 * PRF output → HKDF-SHA256 → AES-GCM wrapping key — the same UK the master
 * password wraps: two envelopes, one key (unlock methods are additive, never
 * re-encrypt anything). Per-credential secrets mean each enrolled passkey
 * carries its own envelope row (max 5, industry bound).
 *
 * Enrollment requires the master password as step-up: the UK is imported
 * non-extractable by memory posture, so wrapping it for a NEW factor needs
 * its bytes exactly once — re-derived locally, zeroized immediately. This is
 * the industry shape (Bitwarden identical): adding an unlock factor is a
 * sensitive operation and proves knowledge of the existing one.
 */
import { wrapEnvelope, unwrapEnvelope, b64encode, b64decode, unlockWithPassword, unwrapUkBytes } from './vault-crypto';

const te = new TextEncoder();

/** Domain-separating PRF input — fixed by construction: the per-credential
 *  secret keys the HMAC inside the authenticator, so one constant salt is
 *  correct; versioning prefix keeps a migration door open. */
const PRF_EVAL_INPUT = te.encode('primebrick-vault-prf-eval:v1');
const HKDF_INFO = te.encode('primebrick-vault-passkey-wrap:v1');

type PrfExtensionResults = {
	prf?: { results?: { first?: ArrayBuffer; second?: ArrayBuffer }; enabled?: boolean };
};

/** PRF capability probe — false on Windows 10, old Win11, profile-local
 *  Chrome passkeys, YubiKey-on-iOS (ratified support matrix, plan round-2).
 *  The master password fallback is structurally mandatory — never hidden. */
export async function prfCapable(): Promise<boolean> {
	try {
		if (typeof PublicKeyCredential === 'undefined') return false;
		const caps = await (PublicKeyCredential as unknown as { getClientCapabilities?: () => Promise<Map<string, boolean>> }).getClientCapabilities?.();
		return caps?.get('prf') === true;
	} catch {
		return false;
	}
}

async function runPrfCeremony(allowCredentialIds: string[]): Promise<{ credentialId: string; prfOutput: ArrayBuffer }> {
	const challenge = crypto.getRandomValues(new Uint8Array(32));
	const allowCredentials = allowCredentialIds.map((id) => ({
		type: 'public-key' as const,
		id: b64decode(id),
	}));
	// extensions carry the prf eval — the type surface lags the spec, the
	// runtime is the contract (probe-verified on the reference machine).
	const options: PublicKeyCredentialRequestOptions = {
		challenge,
		userVerification: 'required',
		extensions: {
			prf: { eval: { first: PRF_EVAL_INPUT.buffer as ArrayBuffer } },
		} as never,
	};
	if (allowCredentials.length > 0) options.allowCredentials = allowCredentials;
	const cred = (await navigator.credentials.get({ publicKey: options })) as PublicKeyCredential | null;
	if (!cred) throw new Error('passkey ceremony aborted — no credential returned');
	const ext = cred.getClientExtensionResults() as PrfExtensionResults;
	const prfOutput = ext.prf?.results?.first;
	if (!prfOutput || prfOutput.byteLength === 0) {
		throw new Error('passkey did not evaluate the prf extension — this authenticator cannot unlock the vault (use the master password)');
	}
	// credential id — rawId is the binary form; base64url-ish standard base64 storage
	const credentialId = b64encode(new Uint8Array(cred.rawId as ArrayBuffer));
	return { credentialId, prfOutput };
}

async function prfWrappingKey(prfOutput: ArrayBuffer): Promise<CryptoKey> {
	const ikm = await crypto.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveBits']);
	const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: HKDF_INFO as never }, ikm, 256);
	return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export interface PasskeyEnrollment {
	credential_id: string;
	envelope: string;
}

/**
 * Enrollment — step-up ceremony: master password re-proven locally, passkey
 * ceremony runs, the UK bytes exist exactly once inside this function and
 * are zeroized before returning. `keyMaterial` is the unlock material the
 * server already serves the owner (salt/params/password envelope).
 */
export async function enrollPasskey(
	masterPassword: string,
	keyMaterial: { argon2_salt: string; argon2_params: string; password_envelope: string },
): Promise<PasskeyEnrollment> {
	// re-derive the uk bytes locally — the ONLY moment they exist after activation
	const ukRaw = await unwrapUkBytes(masterPassword, keyMaterial); // throws on wrong password — local AEAD, zero server involvement
	try {
		const { credentialId, prfOutput } = await runPrfCeremony([]);
		const wrapKey = await prfWrappingKey(prfOutput);
		const envelope = await wrapEnvelope(wrapKey, ukRaw);
		return { credential_id: credentialId, envelope };
	} finally {
		ukRaw.fill(0);
	}
}

/**
 * Unlock — passkey ceremony against the enrolled credential ids, then local
 * AEAD unwrap of the matching envelope. Wrong/tampered envelope = AEAD throw,
 * same mathematical answer as a wrong password: no oracle anywhere.
 */
export async function unlockWithPasskey(keyMaterial: {
	passkey_envelopes: { credential_id: string; envelope: string }[];
}): Promise<CryptoKey> {
	const envelopes = keyMaterial.passkey_envelopes ?? [];
	if (envelopes.length === 0) throw new Error('no passkey enrolled for this vault');
	const { credentialId, prfOutput } = await runPrfCeremony(envelopes.map((e) => e.credential_id));
	const match = envelopes.find((e) => e.credential_id === credentialId);
	if (!match) throw new Error('the passkey used is not enrolled in this vault');
	const wrapKey = await prfWrappingKey(prfOutput);
	const ukRaw = await unwrapEnvelope(wrapKey, match.envelope); // throws on tamper — AEAD is enforcement
	try {
		return await crypto.subtle.importKey('raw', ukRaw as never, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
	} finally {
		ukRaw.fill(0);
	}
}

export { unlockWithPassword };
