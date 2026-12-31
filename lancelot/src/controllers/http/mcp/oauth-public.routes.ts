/**
 * oauth-public factory routes — MCP OAuth 2.1 facade on the Ory chain
 * (iam lane, iam-mcp-facade-migration M2-M5 rewrite).
 *
 * R-IAM-7 ratified architecture: the facade stays in lancelot, MCP clients
 * never touch hydra directly. Hydra is the sole system-of-record for clients
 * (DECISIONS 2026-12-30 — the mcp_oauth_clients shadow table dies; in the
 * casdoor era individual clients never existed upstream at all).
 *
 * What each endpoint is in the hydra era:
 *  - POST /mcp/oauth/register — RFC 7591 DCR: validates metadata, creates the
 *    client IN HYDRA with explicit credentials and a closed audience
 *    whitelist (canonical + MCP resource — consent-time injection can never
 *    exceed what registration declared).
 *  - DELETE /mcp/oauth/register/:clientId — secret-verified (token-endpoint
 *    oracle — hydra never exposes secrets back) hydra deletion.
 *  - GET /mcp/oauth/authorize — fresh: validate client/redirect/PKCE against
 *    hydra truth, open a server-side consent transaction, redirect to the FE
 *    consent page. Continuation (?transaction_id): consume the transaction
 *    atomically, run the hydra dance server-side with the consenting user's
 *    identity as subject, harvest the code, redirect to the CLIENT's own
 *    redirect_uri. There is no upstream callback anymore — nothing external
 *    ever redirects back to lancelot.
 *  - POST /mcp/oauth/token — transparent proxy to hydra's token endpoint:
 *    hydra natively enforces client authentication, redirect match, PKCE
 *    verifier, single-use codes and refresh rotation. Errors pass through
 *    in hydra's own RFC 6749 shape.
 *
 * Unchanged platform mechanics: error_format "oauth" (RFC 6749/7591 wire),
 * traffic keying table (token → body.client_id, authorize → query.client_id,
 * register/delete → ip_only), factory control unions for redirects.
 */

import type { IncomingMessage } from "node:http";
import {
  logger,
  extJsonParse,
  OAuthError,
  type RpcRoute,
} from "@primebrick/sdk";
import { mergedOpenApiSpec } from "../../../openapi/spec.js";
import { buildAggregatedOpenApiSpec } from "../../../openapi/aggregated-spec.js";
import {
  buildAuthorizationServerMetadata,
  buildProtectedResourceMetadata,
} from "./oauth-metadata.router.js";
import { sendJson } from "../../../http/sdk-route-adapter.js";
import { getConfigEntriesService } from "../../../modules/auth/services/config-entries.service.js";
import {
  consumeOauthTransaction,
  createOauthTransaction,
  getOauthTransaction,
} from "../../../modules/mcp/oauth/oauth-transaction.service.js";
import {
  createMcpClient,
  deleteMcpClient,
  getMcpClient,
  mcpResourceAudience,
  verifyClientSecret,
} from "../../../modules/mcp/oauth/hydra-mcp-client.service.js";
import { runMcpHydraDance } from "../../../modules/mcp/oauth/mcp-hydra-dance.js";
import { getOryConfig } from "../../../modules/auth/services/ory/ory-config.js";
import { PRIMEBRICK_API_AUDIENCE } from "../../../modules/auth/services/machine-profile.service.js";

/**
 * Raw-request variant of the legacy express `getPublicBaseUrl` — same
 * derivation (x-forwarded-proto/host, host fallback, fixed dev fallback).
 */
function publicBaseUrl(req: IncomingMessage): string {
  const fwdProto = req.headers["x-forwarded-proto"] as string | undefined;
  const fwdHost = req.headers["x-forwarded-host"] as string | undefined;
  const host = fwdHost ?? req.headers.host;
  if (host) return `${fwdProto ?? "http"}://${host}`;
  return "http://localhost:3001";
}

const IP_ONLY = { class: "auth-public", ip_only: true } as const;

/** RFC 6749 §4.1.3 — Token Request parameters. */
interface TokenRequest {
  grant_type?: string;
  code?: string;
  redirect_uri?: string;
  client_id?: string;
  client_secret?: string;
  code_verifier?: string;
  refresh_token?: string;
  scope?: string;
}

/** RFC 7591 §2 — Client Metadata (request body). */
interface ClientRegistrationRequest {
  redirect_uris?: string[];
  client_name?: string;
  grant_types?: string[];
  response_types?: string[];
  token_endpoint_auth_method?: string;
  scope?: string;
  client_uri?: string;
  logo_uri?: string;
  policy_uri?: string;
  tos_uri?: string;
}

/** Generate a random client secret (64 hex chars = 256 bits). */
function generateClientSecret(): string {
  return crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
}

/**
 * Determine the FE base URL — same closed-set config_entries lookup the
 * legacy authorize router used (no PUBLIC_FE_URL env var).
 */
async function getFeBaseUrl(): Promise<string> {
  const row = await getConfigEntriesService().findByKey("frontend_url");
  if (!row?.value) {
    throw new Error("[mcp] frontend_url is missing in config_entries table");
  }
  return row.value.replace(/\/$/, "");
}

/** Re-throw OAuthError as-is; wrap anything else in the legacy catch-all shape. */
function wrapUnexpected(err: unknown, fallback: string): never {
  if (err instanceof OAuthError) throw err;
  logger.error("Error:", { tags: ["mcp"], error: err });
  throw new OAuthError("server_error", err instanceof Error ? err.message : fallback, 500);
}

export const oauthPublicRoutes: RpcRoute[] = [
  {
    method: "GET",
    path: "/.well-known/oauth-authorization-server",
    auth: "public",
    traffic: { ...IP_ONLY },
    handler: async ({ req, res }) => {
      try {
        const baseUrl = publicBaseUrl(req);
        sendJson(res, await buildAuthorizationServerMetadata(baseUrl));
      } catch (err) {
        logger.error("AS metadata error:", { tags: ["mcp"], error: err });
        sendJson(res, {
          error: "server_error",
          error_description: err instanceof Error ? err.message : "Failed to build AS metadata",
        }, 500);
      }
    },
  },
  {
    method: "GET",
    path: "/.well-known/oauth-protected-resource/mcp",
    auth: "public",
    traffic: { ...IP_ONLY },
    handler: async ({ req, res }) => {
      try {
        const baseUrl = publicBaseUrl(req);
        const oauthMetadata = await buildAuthorizationServerMetadata(baseUrl);
        const resourceServerUrl = new URL(`${baseUrl}/mcp`);
        sendJson(res, buildProtectedResourceMetadata(oauthMetadata, resourceServerUrl));
      } catch (err) {
        logger.error("PRM metadata error:", { tags: ["mcp"], error: err });
        sendJson(res, {
          error: "server_error",
          error_description: err instanceof Error ? err.message : "Failed to build PRM",
        }, 500);
      }
    },
  },
  {
    method: "GET",
    path: "/api/v1/openapi.json",
    auth: "public",
    traffic: { ...IP_ONLY },
    handler: async ({ res }) => {
      sendJson(res, mergedOpenApiSpec());
    },
  },
  {
    method: "GET",
    path: "/api/v1/openapi/aggregated.json",
    auth: "public",
    traffic: { ...IP_ONLY },
    handler: async ({ res }) => {
      sendJson(res, await buildAggregatedOpenApiSpec());
    },
  },

  // ─── POST /mcp/oauth/token — transparent hydra proxy (RFC 6749) ───────────
  {
    method: "POST",
    path: "/mcp/oauth/token",
    auth: "public",
    body_format: "form",
    error_format: "oauth",
    traffic: {
      class: "auth-public",
      user_key: (ctx) => {
        const body = ctx.body as { client_id?: unknown } | null;
        return body && typeof body.client_id === "string" ? body.client_id : null;
      },
    },
    body: (raw) => raw as TokenRequest,
    handler: async ({ body }) => {
      const params = body as TokenRequest;
      try {
        if (!params.grant_type) {
          throw new OAuthError("invalid_request", "grant_type is required", 400);
        }
        if (!params.client_id) {
          throw new OAuthError("invalid_client", "client_id is required", 400);
        }
        if (params.grant_type !== "authorization_code" && params.grant_type !== "refresh_token") {
          throw new OAuthError(
            "unsupported_grant_type",
            `Grant type '${params.grant_type}' is not supported`,
            400,
          );
        }

        const cfg = await getOryConfig();
        if (!cfg) {
          throw new OAuthError("server_error", "Ory engine not configured", 500);
        }

        // transparent proxy — hydra enforces client authentication, redirect
        // match, PKCE verifier, single-use and rotation natively. Only the
        // parameters the client sent travel; nothing is invented server-side.
        const formData = new URLSearchParams();
        formData.append("grant_type", params.grant_type);
        formData.append("client_id", params.client_id);
        if (params.client_secret) formData.append("client_secret", params.client_secret);
        if (params.code) formData.append("code", params.code);
        if (params.redirect_uri) formData.append("redirect_uri", params.redirect_uri);
        if (params.code_verifier) formData.append("code_verifier", params.code_verifier);
        if (params.refresh_token) formData.append("refresh_token", params.refresh_token);
        if (params.scope) formData.append("scope", params.scope);

        const hydraRes = await fetch(`${cfg.hydra_public_url}/oauth2/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: formData.toString(),
        });
        const hydraBody = (await hydraRes.text().then((t) => extJsonParse<any>(t))) as Record<string, unknown>;

        if (!hydraRes.ok) {
          return {
            _control: "response",
            status: hydraRes.status,
            body: {
              error: hydraBody.error ?? "server_error",
              error_description: hydraBody.error_description ?? hydraBody.error_hint ?? "Token exchange failed",
            },
          };
        }

        return {
          access_token: hydraBody.access_token,
          // hydra serializes "bearer" lowercase; the facade contract has
          // always delivered the RFC 6749 §5.1 capitalized shape integrators
          // compare against — normalized here, never client-side.
          token_type: "Bearer",
          expires_in: typeof hydraBody.expires_in === "bigint" ? Number(hydraBody.expires_in) : hydraBody.expires_in,
          refresh_token: hydraBody.refresh_token,
          scope: hydraBody.scope,
        };
      } catch (err) {
        wrapUnexpected(err, "Token exchange failed");
      }
    },
  },

  // ─── POST /mcp/oauth/register — RFC 7591 DCR onto hydra ───────────────────
  {
    method: "POST",
    path: "/mcp/oauth/register",
    auth: "public",
    error_format: "oauth",
    traffic: { ...IP_ONLY },
    body: (raw) => raw as ClientRegistrationRequest,
    handler: async ({ body: rawBody, req }) => {
      const body = rawBody as ClientRegistrationRequest;
      try {
        if (!body.redirect_uris || !Array.isArray(body.redirect_uris) || body.redirect_uris.length === 0) {
          throw new OAuthError(
            "invalid_client_metadata",
            "redirect_uris is required and must be a non-empty array",
            400,
          );
        }

        for (const uri of body.redirect_uris) {
          try {
            new URL(uri);
          } catch {
            throw new OAuthError("invalid_client_metadata", `Invalid redirect_uri: ${uri}`, 400);
          }
        }

        const clientId = `mcp_${crypto.randomUUID().replace(/-/g, "")}`;
        const authMethod = body.token_endpoint_auth_method ?? "client_secret_post";
        const clientSecret = authMethod === "none" ? null : generateClientSecret();
        const grantTypes = body.grant_types ?? ["authorization_code", "refresh_token"];
        const responseTypes = body.response_types ?? ["code"];
        // offline_access is the refresh-token scope in hydra — the facade
        // contract always issued refresh tokens, so the client must own it.
        const scopeWords = new Set((body.scope ?? "openid profile email mcp:tools").split(" ").filter((s) => s.length > 0));
        scopeWords.add("offline_access");
        const scope = [...scopeWords].join(" ");

        const baseUrl = publicBaseUrl(req);
        await createMcpClient({
          client_id: clientId,
          client_secret: clientSecret,
          client_name: body.client_name ?? null,
          redirect_uris: body.redirect_uris,
          grant_types: grantTypes,
          response_types: responseTypes,
          token_endpoint_auth_method: authMethod,
          scope,
          audience: mcpAudienceWhitelist(baseUrl),
        });

        return {
          _control: "response",
          status: 201,
          body: {
            client_id: clientId,
            client_secret: clientSecret,
            client_id_issued_at: Math.floor(Date.now() / 1000),
            client_secret_expires_at: 0, // 0 = never expires per RFC 7591
            redirect_uris: body.redirect_uris,
            client_name: body.client_name ?? null,
            grant_types: grantTypes,
            response_types: responseTypes,
            token_endpoint_auth_method: authMethod,
            scope,
          },
        };
      } catch (err) {
        wrapUnexpected(err, "Registration failed");
      }
    },
  },

  // ─── DELETE /mcp/oauth/register/:clientId (RFC 7591 §3.3) ─────────────────
  {
    method: "DELETE",
    path: "/mcp/oauth/register/:clientId",
    auth: "public",
    error_format: "oauth",
    traffic: { ...IP_ONLY },
    body: (raw) =>
      (typeof raw === "object" && raw !== null ? raw : {}) as { client_secret?: string },
    handler: async ({ params, body, res }) => {
      try {
        const clientId = String(params.clientId);
        const client = await getMcpClient(clientId);
        if (!client) {
          throw new OAuthError("invalid_client", "Client not found", 404);
        }
        // secret-as-authorization — hydra never exposes secrets back, so the
        // token-endpoint oracle is the only truthful verification.
        const secretBody = body as { client_secret?: string } | undefined;
        const presented = typeof secretBody?.client_secret === "string" ? secretBody.client_secret : "";
        if (!presented || !(await verifyClientSecret(clientId, presented))) {
          throw new OAuthError("invalid_client", "Invalid client_secret", 401);
        }
        const deleted = await deleteMcpClient(clientId);
        if (!deleted) {
          throw new OAuthError("invalid_client", "Client not found", 404);
        }
        // 204 with EMPTY body — the factory control union carries JSON bodies
        // only, so the handler owns the response here (writableEnded-guarded).
        res.writeHead(204);
        res.end();
        return null;
      } catch (err) {
        wrapUnexpected(err, "Delete failed");
      }
    },
  },

  // ─── GET /mcp/oauth/authorize (RFC 6749 §4.1.1, consent + server-side dance)
  {
    method: "GET",
    path: "/mcp/oauth/authorize",
    auth: "public",
    error_format: "oauth",
    traffic: {
      class: "auth-public",
      user_key: (ctx) => ctx.query.get("client_id"),
    },
    handler: async ({ query, req }) => {
      try {
        const transactionId = query.get("transaction_id");
        const baseUrl = publicBaseUrl(req);

        if (transactionId) {
          // continuation — peek first, consume atomically only at the dance:
          // a pending/unapproved attempt must NOT burn the transaction (the
          // user's consent act may still be in flight), while the atomic
          // GETDEL guarantees exactly one continuation ever runs the dance.
          const peek = await getOauthTransaction(transactionId).catch((err) => {
            throw new OAuthError("server_error", err instanceof Error ? err.message : "OAuth transaction store unavailable", 500);
          });
          if (!peek) throw new OAuthError("invalid_request", "Invalid or expired transaction_id", 400);
          if (peek.consent_status !== "approved") throw new OAuthError("invalid_request", "OAuth transaction is not approved", 400);
          if (!peek.consent_idp_code) throw new OAuthError("server_error", "Approved transaction carries no consent identity", 500);
          const tx = await consumeOauthTransaction(transactionId).catch((err) => {
            throw new OAuthError("server_error", err instanceof Error ? err.message : "OAuth transaction store unavailable", 500);
          });
          if (!tx) throw new OAuthError("invalid_request", "Invalid or expired transaction_id", 400);

          const cfg = await getOryConfig();
          if (!cfg) throw new OAuthError("server_error", "Ory engine not configured", 500);

          // invariant: a transaction at the token-minting stage is post-consent —
          // the subject was recorded by the consent act; its absence means a
          // corrupted transaction, never a client fault (server_error is honest).
          if (!tx.consent_idp_code) throw new OAuthError("server_error", "Consent subject missing from transaction", 500);
          const dance = await runMcpHydraDance(cfg, {
            client_id: tx.mcp_client_id,
            redirect_uri: tx.client_redirect_uri,
            scope: tx.scope,
            code_challenge: tx.code_challenge,
            subject: peek.consent_idp_code,
            resource_audience: mcpResourceAudience(baseUrl),
          });
          if (!dance.ok) {
            throw new OAuthError("server_error", `Authorization dance failed: ${dance.detail}`, 500);
          }
          const clientParams = new URLSearchParams({
            code: dance.code,
            ...(tx.client_state ? { state: tx.client_state } : {}),
          });
          return { _control: "redirect", url: `${tx.client_redirect_uri}?${clientParams.toString()}` };
        }

        // fresh authorization request — validate against hydra truth
        const clientIdParam = query.get("client_id");
        const redirectUri = query.get("redirect_uri");
        const responseType = query.get("response_type");
        const stateParam = query.get("state");
        const scopeParam = query.get("scope");
        const codeChallenge = query.get("code_challenge");
        const codeChallengeMethod = query.get("code_challenge_method");

        if (!clientIdParam) throw new OAuthError("invalid_request", "client_id is required", 400);
        if (!redirectUri) throw new OAuthError("invalid_request", "redirect_uri is required", 400);
        if (responseType !== "code") throw new OAuthError("unsupported_response_type", "Only response_type=code is supported", 400);
        const client = await getMcpClient(clientIdParam);
        if (!client) throw new OAuthError("invalid_client", "Unknown client_id", 400);
        if (!client.redirect_uris.includes(redirectUri)) {
          throw new OAuthError("invalid_request", "redirect_uri does not match a registered URI", 400);
        }

        if (!codeChallenge || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
          throw new OAuthError("invalid_request", "code_challenge is required and must be a valid PKCE challenge", 400);
        }
        if (codeChallengeMethod !== "S256") throw new OAuthError("invalid_request", "code_challenge_method must be S256", 400);

        const tx = await createOauthTransaction({
          mcp_client_id: clientIdParam,
          client_redirect_uri: redirectUri,
          client_state: stateParam ?? "",
          scope: scopeParam ?? "openid profile email",
          code_challenge: codeChallenge,
        }).catch((err) => {
          throw new OAuthError("server_error", err instanceof Error ? err.message : "OAuth transaction store unavailable", 500);
        });

        const feBaseUrl = await getFeBaseUrl();
        const consentParams = new URLSearchParams({
          transaction_id: tx.transaction_id,
          mcp_client_name: client.client_name ?? clientIdParam,
          scope: tx.scope,
        });
        return { _control: "redirect", url: `${feBaseUrl}/mcp/consent?${consentParams.toString()}` };
      } catch (err) {
        wrapUnexpected(err, "Authorization failed");
      }
    },
  },
];

/** The closed audience whitelist every MCP client is registered with. */
function mcpAudienceWhitelist(baseUrl: string): string[] {
  return [PRIMEBRICK_API_AUDIENCE, mcpResourceAudience(baseUrl)];
}
