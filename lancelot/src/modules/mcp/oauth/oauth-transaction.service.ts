/**
 * MCP OAuth transaction service — server-side consent transaction store.
 *
 * Security boundary for the MCP OAuth facade: the BE never trusts client-
 * supplied state or consent flags. A transaction is random, short-lived,
 * server-side stored, consent-bound and consumed atomically exactly once.
 * Redis is mandatory here: unlike best-effort cache usage, this is security
 * state, so every entry point fails closed when the client is unavailable.
 *
 * Hydra-era shape (iam-mcp-facade-migration M3): the casdoor-era correlation
 * machinery (casdoor_state index, code-hash redemption index) is gone — the
 * upstream dance is fully server-side now, no external party ever redirects
 * back to lancelot, and hydra itself validates the code at token exchange
 * (client binding, redirect match, PKCE verifier, single-use) natively.
 * What remains here is exactly the consent state machine: pending →
 * approved/denied, single-use continuation.
 */

import { extJsonParse, extJsonStringify, getRedisClient } from "@primebrick/sdk";
import { randomBase64Url } from "../../../crypto-utils.js";

const PREFIX = "primebrick:mcp_oauth_tx";
const TTL_MS = 10 * 60_000;

export interface McpOauthTransaction {
  version: 1;
  transaction_id: string;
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
}

export interface ConsentIdentity {
  user_uuid: string;
  idp_code?: string;
  idp_username?: string;
}

function txKey(transactionId: string): string {
  return `${PREFIX}:tx:${transactionId}`;
}

function redis() {
  const client = getRedisClient();
  if (!client) throw new Error("Redis client unavailable — MCP OAuth transactions are fail-closed security state");
  return client;
}

function randomId(): string {
  return randomBase64Url(32);
}

function parseTx(raw: unknown): McpOauthTransaction | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed = extJsonParse<Record<string, unknown>>(raw);
    if (!parsed || Number(parsed.version) !== 1) return null;
    // ext-json intentionally materializes integers as bigint; normalize the
    // numeric protocol field back to the transaction model's TS shape.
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
  return tx;
}

/**
 * Consume the transaction atomically at continuation time — the dance runs
 * exactly once per approval. Replaying the continuation finds nothing and
 * can never issue a second code.
 */
export async function consumeOauthTransaction(transactionId: string): Promise<McpOauthTransaction | null> {
  const raw = await redis().sendCommand(["GETDEL", txKey(transactionId)]);
  const tx = parseTx(raw);
  if (!tx || isExpired(tx)) return null;
  return tx;
}
