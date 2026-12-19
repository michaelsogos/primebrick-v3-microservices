/**
 * oauth-public factory routes — S2 cheap-reads slice + S5 oauth/dcr migration.
 *
 * RpcRoute declarations for the protocol-mandated discovery documents, the
 * public OpenAPI surface, and the OAuth 2.1 / RFC 7591 flow endpoints
 * (S5 — security-auth-bruteforce-hardening Turn 9b).
 *
 * S5 migration notes:
 * - The five flow routes (token/register/delete/authorize/callback) are a
 *   byte-exact transcription of the deleted legacy express routers
 *   (oauth-token.router.ts, oauth-dcr.router.ts, oauth-authorize.router.ts).
 * - error_format: "oauth" — OAuth clients cannot parse problem+json; errors
 *   are thrown as OAuthError and serialized by the factory in RFC 6749/7591
 *   shape. The legacy catch-all (ANY unexpected error → server_error 500) is
 *   replicated by an explicit wrap in each handler.
 * - Redirects use the factory `{_control: "redirect"}` union; non-200 statuses
 *   (casdoor error forwarding, 201 registration) use `{_control: "response"}`;
 *   DELETE 204 writes res directly (empty body — the factory union carries
 *   JSON bodies only).
 * - Traffic keying table (plan-ratified): token → body.client_id, authorize →
 *   query.client_id, register/delete/callback → ip_only. Form-body keying
 *   visibility is guaranteed by SDK d5148e6.
 * - Express-ism transcription: `req.protocol`/`req.get("host")` → the same
 *   publicBaseUrl derivation the S2 routes already use.
 */

import type { IncomingMessage } from "node:http";
import { randomUUID } from "node:crypto";
import {
  logger,
  getAuthConfig,
  extJsonStringify,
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
import { OAuthClientService, type OAuthClient } from "../../../modules/mcp/oauth/oauth-client.service.js";
import { getConfigEntriesService } from "../../../modules/auth/services/config-entries.service.js";
import {
  bindAuthorizationCode,
  consumeTransactionByCasdoorState,
  consumeTransactionByCode,
  createOauthTransaction,
  getOauthTransaction,
  sha256Base64Url,
  type McpOauthTransaction,
} from "../../../modules/mcp/oauth/oauth-transaction.service.js";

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

const oauthService = new OAuthClientService();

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
  return randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
}

/** Build the RFC 7591 registration response from the stored client. */
function toRegistrationResponse(client: OAuthClient) {
  return {
    client_id: client.client_id,
    client_secret: client.client_secret,
    client_id_issued_at: Math.floor(client.client_id_issued_at!.getTime() / 1000),
    client_secret_expires_at: client.client_secret_expires_at
      ? Math.floor(client.client_secret_expires_at.getTime() / 1000)
      : 0, // 0 = never expires per RFC 7591
    redirect_uris: client.redirect_uris,
    client_name: client.client_name,
    grant_types: client.grant_types,
    response_types: client.response_types,
    token_endpoint_auth_method: client.token_endpoint_auth_method,
    scope: client.scope,
  };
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
function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    return extJsonParse<Record<string, unknown>>(Buffer.from(parts[1], "base64url").toString("utf-8"));
  } catch {
    return null;
  }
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
        const cfg = getAuthConfig();
        sendJson(res, await buildAuthorizationServerMetadata(baseUrl, cfg));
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
        const cfg = getAuthConfig();
        const oauthMetadata = await buildAuthorizationServerMetadata(baseUrl, cfg);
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

  // ─── S5 — POST /mcp/oauth/token (RFC 6749) ────────────────────────────────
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
    handler: async ({ body, req }) => {
      const params = body as TokenRequest;
      try {
        if (!params.grant_type) {
          throw new OAuthError("invalid_request", "grant_type is required", 400);
        }

        const clientId = params.client_id;
        const clientSecret = params.client_secret;

        if (!clientId) {
          throw new OAuthError("invalid_client", "client_id is required", 400);
        }

        const client = await oauthService.findByClientId(clientId);
        if (!client) {
          throw new OAuthError("invalid_client", "Unknown client_id", 401);
        }

        if (client.token_endpoint_auth_method === "client_secret_post") {
          if (!client.client_secret || client.client_secret !== clientSecret) {
            throw new OAuthError("invalid_client", "Invalid client_secret", 401);
          }
        }

        const cfg = await getAuthConfig();
        if (!cfg.idp_endpoint) {
          throw new OAuthError("server_error", "Casdoor endpoint not configured", 500);
        }

        const casdoorClientId = cfg.oidc.client_id;
        const casdoorClientSecret = cfg.oidc.client_secret;
        if (!casdoorClientId || !casdoorClientSecret) {
          throw new OAuthError("server_error", "OIDC client credentials not configured", 500);
        }

        const casdoorTokenUrl = `${cfg.idp_endpoint}/api/login/oauth/access_token`;
        const formData = new URLSearchParams();
        let authorizationTx: McpOauthTransaction | null = null;

        if (params.grant_type === "authorization_code") {
          if (!params.code) {
            throw new OAuthError("invalid_request", "code is required for authorization_code grant", 400);
          }
          if (!params.redirect_uri) {
            throw new OAuthError("invalid_request", "redirect_uri is required for authorization_code grant", 400);
          }
          if (!params.code_verifier) {
            throw new OAuthError("invalid_request", "code_verifier is required for authorization_code grant", 400);
          }
          authorizationTx = await consumeTransactionByCode(params.code).catch((err) => {
            throw new OAuthError("server_error", err instanceof Error ? err.message : "OAuth transaction store unavailable", 500);
          });
          if (!authorizationTx) {
            throw new OAuthError("invalid_grant", "Invalid, expired, or already-used authorization code", 400);
          }
          if (authorizationTx.mcp_client_id !== clientId) {
            throw new OAuthError("invalid_grant", "Authorization code was not issued to this client", 400);
          }
          if (params.redirect_uri !== authorizationTx.client_redirect_uri) {
            throw new OAuthError("invalid_grant", "redirect_uri does not match the authorization transaction", 400);
          }
          if (sha256Base64Url(params.code_verifier) !== authorizationTx.code_challenge) {
            throw new OAuthError("invalid_grant", "Invalid code_verifier", 400);
          }
          if (authorizationTx.consent_status !== "approved") {
            throw new OAuthError("invalid_grant", "Authorization transaction is not approved", 400);
          }
          formData.append("grant_type", "authorization_code");
          formData.append("client_id", casdoorClientId);
          formData.append("client_secret", casdoorClientSecret);
          formData.append("code", params.code);
          const baseUrl = publicBaseUrl(req);
          formData.append("redirect_uri", `${baseUrl}/mcp/oauth/callback`);
          formData.append("code_verifier", params.code_verifier);
        } else if (params.grant_type === "refresh_token") {
          if (!params.refresh_token) {
            throw new OAuthError("invalid_request", "refresh_token is required for refresh_token grant", 400);
          }
          formData.append("grant_type", "refresh_token");
          formData.append("client_id", casdoorClientId);
          formData.append("client_secret", casdoorClientSecret);
          formData.append("refresh_token", params.refresh_token);
          formData.append("scope", params.scope ?? "openid profile email");
        } else {
          throw new OAuthError(
            "unsupported_grant_type",
            `Grant type '${params.grant_type}' is not supported`,
            400,
          );
        }

        const casdoorResponse = await fetch(casdoorTokenUrl, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: formData.toString(),
        });

        const casdoorData = (await casdoorResponse.text().then((t) => extJsonParse<any>(t))) as Record<string, unknown>;

        if (!casdoorResponse.ok) {
          return {
            _control: "response",
            status: casdoorResponse.status,
            body: {
              error: casdoorData.error ?? "server_error",
              error_description: casdoorData.error_description ?? casdoorData.message ?? "Token exchange failed",
            },
          };
        }

        if (authorizationTx?.consent_idp_code && typeof casdoorData.access_token === "string") {
          const tokenPayload = decodeJwtPayload(casdoorData.access_token);
          if (!tokenPayload?.sub || tokenPayload.sub !== authorizationTx.consent_idp_code) {
            throw new OAuthError("invalid_grant", "Authenticated subject does not match the consent subject", 400);
          }
        }

        return {
          access_token: casdoorData.access_token,
          token_type: casdoorData.token_type ?? "Bearer",
          expires_in: casdoorData.expires_in ?? 3600,
          refresh_token: casdoorData.refresh_token,
          scope: params.scope ?? client.scope,
        };
      } catch (err) {
        wrapUnexpected(err, "Token exchange failed");
      }
    },
  },

  // ─── S5 — POST /mcp/oauth/register (RFC 7591) ─────────────────────────────
  {
    method: "POST",
    path: "/mcp/oauth/register",
    auth: "public",
    error_format: "oauth",
    traffic: { ...IP_ONLY },
    body: (raw) => raw as ClientRegistrationRequest,
    handler: async ({ body: rawBody }) => {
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

        const clientId = `mcp_${randomUUID().replace(/-/g, "")}`;
        const authMethod = body.token_endpoint_auth_method ?? "client_secret_post";
        const clientSecret = authMethod === "none" ? null : generateClientSecret();

        const client: OAuthClient = {
          client_id: clientId,
          client_secret: clientSecret,
          client_name: body.client_name ?? null,
          redirect_uris: body.redirect_uris,
          grant_types: body.grant_types ?? ["authorization_code", "refresh_token"],
          response_types: body.response_types ?? ["code"],
          token_endpoint_auth_method: authMethod,
          scope: body.scope ?? "mcp:tools",
          client_id_issued_at: undefined,
          client_secret_expires_at: null, // Never expires
        };

        await oauthService.register(client);

        return { _control: "response", status: 201, body: toRegistrationResponse(client) };
      } catch (err) {
        wrapUnexpected(err, "Registration failed");
      }
    },
  },

  // ─── S5 — DELETE /mcp/oauth/register/:clientId (RFC 7591 §3.3) ────────────
  {
    method: "DELETE",
    path: "/mcp/oauth/register/:clientId",
    auth: "public",
    error_format: "oauth",
    traffic: { ...IP_ONLY },
    handler: async ({ params, res }) => {
      try {
        const deleted = await oauthService.deleteByClientId(String(params.clientId));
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

  // ─── S5 — GET /mcp/oauth/authorize (RFC 6749 §4.1.1, consent proxy) ───────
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
        const cfg = await getAuthConfig();
        if (!cfg.idp_endpoint) throw new OAuthError("server_error", "Casdoor endpoint not configured", 500);
        const casdoorClientId = cfg.oidc.client_id;
        if (!casdoorClientId) throw new OAuthError("server_error", "OIDC client_id not configured", 500);
        const casdoorAuthorizeUrl = `${cfg.idp_endpoint}/login/oauth/authorize`;
        const baseUrl = publicBaseUrl(req);
        const beCallbackUrl = `${baseUrl}/mcp/oauth/callback`;

        if (transactionId) {
          const tx = await getOauthTransaction(transactionId).catch((err) => {
            throw new OAuthError("server_error", err instanceof Error ? err.message : "OAuth transaction store unavailable", 500);
          });
          if (!tx) throw new OAuthError("invalid_request", "Invalid or expired transaction_id", 400);
          if (tx.consent_status !== "approved") throw new OAuthError("invalid_request", "OAuth transaction is not approved", 400);
          const casdoorParams = new URLSearchParams({
            client_id: casdoorClientId,
            response_type: "code",
            redirect_uri: beCallbackUrl,
            scope: tx.scope,
            state: tx.casdoor_state,
            code_challenge: tx.code_challenge,
            code_challenge_method: "S256",
          });
          return { _control: "redirect", url: `${casdoorAuthorizeUrl}?${casdoorParams.toString()}` };
        }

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
        const client = await oauthService.findByClientId(clientIdParam);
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

  // ─── S5 — GET /mcp/oauth/callback (Casdoor redirect target) ───────────────
  {
    method: "GET",
    path: "/mcp/oauth/callback",
    auth: "public",
    error_format: "oauth",
    traffic: { ...IP_ONLY },
    handler: async ({ query }) => {
      try {
        const code = query.get("code") ?? undefined;
        const stateEncoded = query.get("state") ?? undefined;
        const error = query.get("error") ?? undefined;
        if (!stateEncoded) throw new OAuthError("invalid_request", "Missing state parameter from Casdoor callback", 400);
        const tx = await consumeTransactionByCasdoorState(stateEncoded).catch((err) => {
          throw new OAuthError("server_error", err instanceof Error ? err.message : "OAuth transaction store unavailable", 500);
        });
        if (!tx) throw new OAuthError("invalid_request", "Invalid, expired, or already-used state parameter", 400);

        if (error) {
          const errorDescription = query.get("error_description") ?? undefined;
          const errorParams = new URLSearchParams({
            error,
            ...(errorDescription ? { error_description: errorDescription } : {}),
            ...(tx.client_state ? { state: tx.client_state } : {}),
          });
          return { _control: "redirect", url: `${tx.client_redirect_uri}?${errorParams.toString()}` };
        }
        if (!code) throw new OAuthError("invalid_request", "Missing code parameter from Casdoor callback", 400);
        if (tx.consent_status !== "approved") throw new OAuthError("invalid_request", "OAuth transaction is not approved", 400);
        await bindAuthorizationCode(tx, code).catch((err) => {
          throw new OAuthError("server_error", err instanceof Error ? err.message : "OAuth transaction store unavailable", 500);
        });
        const clientParams = new URLSearchParams({ code, ...(tx.client_state ? { state: tx.client_state } : {}) });
        return { _control: "redirect", url: `${tx.client_redirect_uri}?${clientParams.toString()}` };
      } catch (err) {
        wrapUnexpected(err, "Callback failed");
      }
    },
  },
];
