/**
 * Hydra-backed MCP OAuth client service — the system-of-record migration
 * (iam lane, iam-mcp-facade-migration M2).
 *
 * In the casdoor era individual MCP clients never existed upstream: the
 * facade used ONE shared casdoor application and invented clients locally in
 * the mcp_oauth_clients table — the original system of truth. In hydra the
 * client model is native first-class (RFC 7591 complete), so truth transfers
 * to hydra and the shadow table dies (DECISIONS 2026-12-30, user-ratified).
 *
 * Operations:
 *  - createMcpClient — admin POST /clients with explicit client_id/secret.
 *    The audience whitelist is closed at creation: the canonical platform
 *    audience plus the MCP resource — hydra refuses audience-minting outside
 *    the client allowlist (measured), so the consent-time injection can
 *    never exceed what the registration declared.
 *  - getMcpClient — admin GET, normalized; null on 404.
 *  - deleteMcpClient — admin DELETE, boolean.
 *  - verifyClientSecret — hydra never exposes secrets back through the admin
 *    API. Verification is the token-endpoint oracle: wrong secret →
 *    invalid_client, right secret + fake grant → invalid_grant. Stateless,
 *    no storage, hydra-native.
 */

import { logger, extJsonParse, extJsonStringify} from "@primebrick/sdk";
import { getOryConfig, type OryConfig } from "../../auth/services/ory/ory-config.js";
import { PRIMEBRICK_API_AUDIENCE } from "../../auth/services/machine-profile.service.js";

export interface HydraMcpClient {
  client_id: string;
  client_name: string | null;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: string;
  scope: string;
}

async function requireOryConfig(): Promise<OryConfig> {
  const cfg = await getOryConfig();
  if (!cfg) {
    throw new Error("Ory engine not configured — the MCP oauth facade requires the ory auth engine");
  }
  return cfg;
}

/** The MCP resource audience — the logical resource the tokens are minted FOR. */
export function mcpResourceAudience(publicBaseUrl: string): string {
  return `${publicBaseUrl.replace(/\/$/, "")}/mcp`;
}

export async function createMcpClient(input: {
  client_id: string;
  client_secret: string | null;
  client_name: string | null;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: string;
  scope: string;
  audience: string[];
}): Promise<void> {
  const cfg = await requireOryConfig();
  const res = await fetch(`${cfg.hydra_admin_url}/clients`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: extJsonStringify({
      client_id: input.client_id,
      client_secret: input.client_secret ?? undefined,
      client_name: input.client_name ?? undefined,
      redirect_uris: input.redirect_uris,
      grant_types: input.grant_types,
      response_types: input.response_types,
      token_endpoint_auth_method: input.token_endpoint_auth_method,
      scope: input.scope,
      audience: input.audience,
      metadata: { primebrick_mcp_client: true },
    }),
  });
  if (res.status !== 201) {
    const detail = await res.text().catch(() => "");
    logger.error("hydra client creation failed", { tags: ["mcp"], status: res.status, detail: detail.slice(0, 300) });
    throw new Error(`Hydra refused the client creation (${res.status})`);
  }
}

export async function getMcpClient(clientId: string): Promise<HydraMcpClient | null> {
  const cfg = await requireOryConfig();
  const res = await fetch(`${cfg.hydra_admin_url}/clients/${encodeURIComponent(clientId)}`);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Hydra client lookup failed (${res.status})`);
  }
  const body = (await res.text().then((t) => extJsonParse(t))) as Record<string, unknown>;
  return {
    client_id: String(body.client_id ?? clientId),
    client_name: (body.client_name as string) ?? null,
    redirect_uris: Array.isArray(body.redirect_uris) ? (body.redirect_uris as string[]) : [],
    grant_types: Array.isArray(body.grant_types) ? (body.grant_types as string[]) : [],
    response_types: Array.isArray(body.response_types) ? (body.response_types as string[]) : [],
    token_endpoint_auth_method: String(body.token_endpoint_auth_method ?? "client_secret_post"),
    scope: String(body.scope ?? ""),
  };
}

export async function deleteMcpClient(clientId: string): Promise<boolean> {
  const cfg = await requireOryConfig();
  const res = await fetch(`${cfg.hydra_admin_url}/clients/${encodeURIComponent(clientId)}`, {
    method: "DELETE",
  });
  if (res.status === 404) return false;
  if (!res.ok && res.status !== 204) {
    throw new Error(`Hydra client deletion failed (${res.status})`);
  }
  return true;
}

/**
 * Secret verification oracle — hydra never returns secrets, so the only
 * truthful check is the token endpoint itself: present client credentials
 * with a deliberately dead grant. Client authentication runs before grant
 * handling, so invalid_client means the secret is wrong (or the client is
 * gone) and anything else means the secret authenticated.
 */
export async function verifyClientSecret(clientId: string, secret: string): Promise<boolean> {
  const cfg = await requireOryConfig();
  const res = await fetch(`${cfg.hydra_public_url}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: "deliberately-dead-verification-probe",
      redirect_uri: "https://verification-probe.invalid/cb",
      client_id: clientId,
      client_secret: secret,
    }).toString(),
  });
  const body = (await res.text().then((t) => extJsonParse(t)).catch(() => null)) as { error?: string } | null;
  if (body?.error === "invalid_client") return false;
  return true;
}
