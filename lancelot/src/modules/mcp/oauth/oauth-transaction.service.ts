/**
 * MCP OAuth transaction service — server-side authorization transaction store.
 *
 * Security boundary for the MCP OAuth facade: the BE never trusts client-
 * supplied state or consent flags. A transaction is random, short-lived,
 * server-side stored, consent-bound and consumed atomically exactly once.
 * Redis is mandatory here: unlike best-effort cache usage, this is security
 * state, so every entry point fails closed when the client is unavailable.
 */

import { createHash, randomBytes } from "node:crypto";
import { extJsonParse, extJsonStringify, getRedisClient } from "@primebrick/sdk";

const PREFIX = "primebrick:mcp_oauth_tx";
const TTL_MS = 10 * 60_000;

export interface McpOauthTransaction {
  version: 1;
  transaction_id: string;
  casdoor_state: string;
  mcp_client_id: string;
  client_redirect_uri: string;
  client_state: string;
  scope: string;
  code_challenge: string;
  code_challenge_method: "S256";
  consent_status: "pending" | "approved";
  consent_user_uuid?: string;
  consent_idp_code?: string;
  consent_idp_username?: string;
  consent_at?: string;
  created_at: string;
  expires_at_ms: number;
  code_hash?: string;
}

export interface ConsentIdentity {
  user_uuid: string;
  idp_code?: string;
  idp_username?: string;
}

function txKey(transactionId: string): string {
  return `${PREFIX}:tx:${transactionId}`;
}
function stateKey(casdoorState: string): string {
  return `${PREFIX}:state:${casdoorState}`;
}
function codeKey(codeHash: string): string {
  return `${PREFIX}:code:${codeHash}`;
}

function redis() {
  const client = getRedisClient();
  if (!client) throw new Error("Redis client unavailable — MCP OAuth transactions are fail-closed security state");
  return client;
}

function randomId(): string {
  return randomBytes(32).toString("base64url");
}

export function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

function parseTx(raw: unknown): McpOauthTransaction | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed = extJsonParse<Record<string, unknown>>(raw);
    if (!parsed || Number(parsed.version) !== 1) return null;
    // ext-json intentionally materializes integers as bigint; normalize the
    // two numeric protocol fields back to the transaction model's TS shape.
    return { ...parsed, version: 1, expires_at_ms: Number(parsed.expires_at_ms) } as McpOauthTransaction;
  } catch {
    return null;
  }
}

function isExpired(tx: McpOauthTransaction): boolean {
  return tx.expires_at_ms <= Date.now();
}

async function writeTx(tx: McpOauthTransaction): Promise<void> {
  const ttl = Math.max(1, tx.expires_at_ms - Date.now());
  await redis().set(txKey(tx.transaction_id), extJsonStringify(tx), { PX: ttl });
}

export async function createOauthTransaction(input: {
  mcp_client_id: string;
  client_redirect_uri: string;
  client_state: string;
  scope: string;
  code_challenge: string;
}): Promise<McpOauthTransaction> {
  const now = Date.now();
  const tx: McpOauthTransaction = {
    version: 1,
    transaction_id: randomId(),
    casdoor_state: randomId(),
    mcp_client_id: input.mcp_client_id,
    client_redirect_uri: input.client_redirect_uri,
    client_state: input.client_state,
    scope: input.scope,
    code_challenge: input.code_challenge,
    code_challenge_method: "S256",
    consent_status: "pending",
    created_at: new Date(now).toISOString(),
    expires_at_ms: now + TTL_MS,
  };
  await writeTx(tx);
  await redis().set(stateKey(tx.casdoor_state), tx.transaction_id, { PX: TTL_MS });
  return tx;
}

export async function getOauthTransaction(transactionId: string): Promise<McpOauthTransaction | null> {
  const tx = parseTx(await redis().get(txKey(transactionId)));
  if (!tx || isExpired(tx)) return null;
  return tx;
}

export async function approveOauthTransaction(
  transactionId: string,
  identity: ConsentIdentity,
): Promise<McpOauthTransaction | null> {
  const tx = await getOauthTransaction(transactionId);
  if (!tx || tx.consent_status !== "pending") return null;
  tx.consent_status = "approved";
  tx.consent_user_uuid = identity.user_uuid;
  if (identity.idp_code) tx.consent_idp_code = identity.idp_code;
  if (identity.idp_username) tx.consent_idp_username = identity.idp_username;
  tx.consent_at = new Date().toISOString();
  await writeTx(tx);
  return tx;
}

/** Deny consumes the transaction without exposing it to further continuation. */
export async function denyOauthTransaction(transactionId: string): Promise<McpOauthTransaction | null> {
  const tx = await getOauthTransaction(transactionId);
  if (!tx) return null;
  await redis().del(txKey(tx.transaction_id));
  await redis().del(stateKey(tx.casdoor_state));
  return tx;
}

/**
 * Consume the state→transaction index atomically. Only the first callback
 * carrying the secret Casdoor state can bind a code; foreign/replayed state
 * has no index and is rejected before any redirect target is trusted.
 */
export async function consumeTransactionByCasdoorState(casdoorState: string): Promise<McpOauthTransaction | null> {
  const txid = await redis().sendCommand(["GETDEL", stateKey(casdoorState)]);
  if (typeof txid !== "string" || !txid) return null;
  const tx = await getOauthTransaction(txid);
  return tx && !isExpired(tx) ? tx : null;
}

/** Bind the Casdoor code hash and create its single-use redemption index. */
export async function bindAuthorizationCode(tx: McpOauthTransaction, code: string): Promise<void> {
  const hash = sha256Base64Url(code);
  tx.code_hash = hash;
  await writeTx(tx);
  const ttl = Math.max(1, tx.expires_at_ms - Date.now());
  await redis().set(codeKey(hash), tx.transaction_id, { PX: ttl });
}

/**
 * Consume the code→transaction index atomically. The first redemption attempt
 * burns the code even if validation or the upstream exchange later fails —
 * fail-closed single-use semantics, matching OAuth authorization-code intent.
 */
export async function consumeTransactionByCode(code: string): Promise<McpOauthTransaction | null> {
  const hash = sha256Base64Url(code);
  const txid = await redis().sendCommand(["GETDEL", codeKey(hash)]);
  if (typeof txid !== "string" || !txid) return null;
  const tx = await getOauthTransaction(txid);
  if (!tx) return null;
  await redis().del(txKey(tx.transaction_id));
  return tx.code_hash === hash && !isExpired(tx) ? tx : null;
}
