/**
 * vault-crypto — the browser-side cryptographic core of the zero-knowledge
 * vault (slice 1). EVERYTHING in this module runs exclusively inside the
 * user's browser: plaintext and key material never leave it in open form.
 *
 * Ratified parameters (probe-measured on reference hardware, plan 3.6):
 *   Argon2id 64 MiB / 3 iterations / parallelism 4 → ~265 ms per unlock
 *   AES-GCM-256 for documents and envelope wrapping
 *   RSA-OAEP-4096 for the user keypair (sharing/escrow shape)
 *   random per-user argon2 salt — NEVER the email (org-managed emails change)
 *
 * Envelope format: base64( iv(12) || ciphertext+tag ) — self-contained,
 * versionable by prefix if ever needed.
 *
 * Memory posture: keys are imported non-extractable the moment derivation/
 * decryption completes, so extractable key bytes exist only transiently
 * inside the operation that produced them and are zeroed right after.
 */
import { argon2id } from 'hash-wasm';
import { extJsonStringify, extJsonParse } from '@primebrick/ui';

const te = new TextEncoder();
const td = new TextDecoder();

// ── base64 helpers (chunked — btoa spread overflows on large payloads) ─────
export function b64encode(bytes: Uint8Array): string {
	let binary = '';
	const CHUNK = 0x8000;
	for (let i = 0; i < bytes.length; i += CHUNK) {
		binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
	}
	return btoa(binary);
}

export function b64decode(b64: string): Uint8Array {
	const binary = atob(b64);
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
	return out;
}

function zeroize(bytes: Uint8Array): void {
	bytes.fill(0);
}

// ── parameters (pinned, versioned per user row server-side) ────────────────
export const ARGON2_PARAMS = { memory: 65536, iterations: 3, parallelism: 4, hashLength: 32, version: 1 } as const;

export function argon2ParamsJson(): string {
	return extJsonStringify(ARGON2_PARAMS);
}

export function generateSalt(): string {
	return b64encode(crypto.getRandomValues(new Uint8Array(16)));
}

// ── Argon2id master-key derivation — the only password use that exists ─────
async function deriveMasterKey(password: string, saltB64: string, paramsJson: string): Promise<Uint8Array> {
	const raw = extJsonParse<Record<string, number | bigint>>(paramsJson);
	// ext-json revives every integer as bigint — correct for domain data, but
	// KDF parameters are crypto inputs: hash-wasm requires plain numbers.
	// The boundary re-types explicitly; values are small by construction.
	const params = {
		parallelism: Number(raw.parallelism),
		memory: Number(raw.memory),
		iterations: Number(raw.iterations),
		hashLength: Number(raw.hashLength),
	};
	const hash = await argon2id({
		password: te.encode(password),
		salt: b64decode(saltB64),
		parallelism: params.parallelism,
		memorySize: params.memory,
		iterations: params.iterations,
		hashLength: params.hashLength,
		outputType: 'binary',
	});
	return new Uint8Array(hash);
}

async function importAesKey(raw: Uint8Array, extractable: boolean): Promise<CryptoKey> {
	return crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt']);
}

// ── AEAD envelope wrap/unwrap — integrity failure IS the wrong-key test ────
export async function wrapEnvelope(key: CryptoKey, plaintext: Uint8Array): Promise<string> {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext as BufferSource));
	const out = new Uint8Array(iv.length + ct.length);
	out.set(iv, 0);
	out.set(ct, iv.length);
	return b64encode(out);
}

export async function unwrapEnvelope(key: CryptoKey, envelopeB64: string): Promise<Uint8Array> {
	const raw = b64decode(envelopeB64);
	const iv = raw.subarray(0, 12);
	const ct = raw.subarray(12);
	// AES-GCM tag verification failure throws — wrong password, tampered blob,
	// same mathematical answer: this is the ONLY test, there is no oracle.
	const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct as BufferSource);
	return new Uint8Array(pt);
}

// ── activation material — everything the server will ever store ────────────
export interface ActivationMaterial {
	argon2_salt: string;
	argon2_params: string;
	password_envelope: string;
	rsa_pubkey: string;
	rsa_privkey_envelope: string;
	uk: CryptoKey; // stays in the browser — the vault opens already unlocked after activation
}

export async function buildActivation(masterPassword: string): Promise<ActivationMaterial> {
	const ukRaw = crypto.getRandomValues(new Uint8Array(32));
	const salt = generateSalt();
	const paramsJson = argon2ParamsJson();

	const masterRaw = await deriveMasterKey(masterPassword, salt, paramsJson);
	const masterKey = await importAesKey(masterRaw, false);
	zeroize(masterRaw);
	try {
		const password_envelope = await wrapEnvelope(masterKey, ukRaw);

		const rsa = await crypto.subtle.generateKey(
			{ name: 'RSA-OAEP', modulusLength: 4096, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
			true,
			['wrapKey', 'unwrapKey'],
		);
		const pubRaw = new Uint8Array(await crypto.subtle.exportKey('spki', rsa.publicKey));
		const privRaw = new Uint8Array(await crypto.subtle.exportKey('pkcs8', rsa.privateKey));

		const ukExtractable = await importAesKey(ukRaw, false);
		const rsa_privkey_envelope = await wrapEnvelope(ukExtractable, privRaw);
		zeroize(privRaw);

		return {
			argon2_salt: salt,
			argon2_params: paramsJson,
			password_envelope,
			rsa_pubkey: b64encode(pubRaw),
			rsa_privkey_envelope,
			uk: ukExtractable,
		};
	} finally {
		zeroize(ukRaw);
	}
}

// ── unlock — derive + AEAD-unwrap locally; failure = wrong password ────────

/** Step-up variant — the RAW uk bytes, for exactly-one-use ceremonies that
 *  must wrap them for a new factor (passkey enrollment). The bytes leave
 *  this function exactly once; the CALLER owns zeroization. Wrong password
 *  throws in the AEAD unwrap — same local math, zero server involvement. */
export async function unwrapUkBytes(
	masterPassword: string,
	keyMaterial: { argon2_salt: string; argon2_params: string; password_envelope: string },
): Promise<Uint8Array> {
	const masterRaw = await deriveMasterKey(masterPassword, keyMaterial.argon2_salt, keyMaterial.argon2_params);
	const masterKey = await importAesKey(masterRaw, false);
	zeroize(masterRaw);
	return await unwrapEnvelope(masterKey, keyMaterial.password_envelope); // throws on wrong password
}

export async function unlockWithPassword(
	masterPassword: string,
	keyMaterial: { argon2_salt: string; argon2_params: string; password_envelope: string },
): Promise<CryptoKey> {
	const ukRaw = await unwrapUkBytes(masterPassword, keyMaterial);
	try {
		return await importAesKey(ukRaw, false);
	} finally {
		zeroize(ukRaw);
	}
}

// ── entry documents — per-entry CEK, whole-document AEAD envelope ──────────
export interface EntryDocument {
	service: string;
	username: string;
	password: string;
	notes: string;
	url?: string;
}

export async function sealEntry(uk: CryptoKey, doc: EntryDocument): Promise<{ ciphertext: string; cek_envelope: string }> {
	const cekRaw = crypto.getRandomValues(new Uint8Array(32));
	try {
		const cek = await importAesKey(cekRaw, false);
		const ciphertext = await wrapEnvelope(cek, te.encode(extJsonStringify(doc)));
		const cek_envelope = await wrapEnvelope(uk, cekRaw);
		return { ciphertext, cek_envelope };
	} finally {
		zeroize(cekRaw);
	}
}

export async function openEntry(
	uk: CryptoKey,
	row: { ciphertext: string; cek_envelope: string },
): Promise<{ doc: EntryDocument; cek: CryptoKey }> {
	const cekRaw = await unwrapEnvelope(uk, row.cek_envelope); // throws if vault key wrong/tampered
	try {
		const cek = await importAesKey(cekRaw, false);
		const pt = await unwrapEnvelope(cek, row.ciphertext); // throws on tampering — AEAD is enforcement
		return { doc: extJsonParse<EntryDocument>(td.decode(pt)), cek };
	} finally {
		zeroize(cekRaw);
	}
}

export async function resealEntry(cek: CryptoKey, doc: EntryDocument): Promise<string> {
	return wrapEnvelope(cek, te.encode(extJsonStringify(doc)));
}
