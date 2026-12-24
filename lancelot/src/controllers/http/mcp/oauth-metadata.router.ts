/**
 * OAuth Metadata — RFC 9728 Protected Resource Metadata + RFC 8414 Authorization Server Metadata.
 *
 * Serves both discovery documents as Express routes:
 *   - GET /.well-known/oauth-protected-resource/mcp — RFC 9728 PRM
 *   - GET /.well-known/oauth-authorization-server — RFC 8414 AS metadata
 *
 * The metadata is built lazily on each request using the current auth config.
 * This allows the routes to be mounted synchronously at startup (before the
 * errorHandler middleware) while still having access to the auth config.
 */

import { buildOAuthProtectedResourceMetadata } from "@modelcontextprotocol/server";
import type { AuthConfig } from "@primebrick/sdk";

/**
 * Determine the public base URL of the BE.
 * Closed-set env contract: no PUBLIC_BASE_URL/PORT env var — derived from
 * the request (proxy headers); the mount-time fallback is the fixed dev
 * port. A `backend_base_url` config_entries key is the production source
 * when introduced.
 */
export function getPublicBaseUrl(req?: { protocol: string; get: (name: string) => string | undefined }): string {
  if (req) {
    const forwardedProto = req.get("x-forwarded-proto");
    const forwardedHost = req.get("x-forwarded-host");
    const host = forwardedHost ?? req.get("host");
    if (host) {
      const proto = forwardedProto ?? req.protocol;
      return `${proto}://${host}`;
    }
  }

  return "http://localhost:3001";
}

/**
 * Build the RFC 8414 Authorization Server Metadata document.
 * Points to the BE's own OAuth endpoints (authorize, token, register).
 */
export async function buildAuthorizationServerMetadata(baseUrl: string, cfg: AuthConfig): Promise<Record<string, unknown>> {
  const issuer = baseUrl;

  return {
    issuer,
    authorization_endpoint: `${baseUrl}/mcp/oauth/authorize`,
    token_endpoint: `${baseUrl}/mcp/oauth/token`,
    registration_endpoint: `${baseUrl}/mcp/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["client_secret_post", "none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: ["mcp:tools", "openid", "profile", "email"],
    revocation_endpoint: cfg.idp_endpoint
      ? `${cfg.idp_endpoint}/api/login/oauth/revoke`
      : undefined,
    service_documentation: `${baseUrl}/api/v1/openapi.json`,
  };
}

/**
 * Build the RFC 9728 Protected Resource Metadata document.
 */
export function buildProtectedResourceMetadata(
  oauthMetadata: Record<string, unknown>,
  resourceServerUrl: URL,
): Record<string, unknown> {
  return buildOAuthProtectedResourceMetadata({
    oauthMetadata: oauthMetadata as never,
    resourceServerUrl,
    scopesSupported: ["mcp:tools", "openid", "profile", "email"],
    resourceName: "Primebrick MCP Server",
    dangerouslyAllowInsecureIssuerUrl:
      resourceServerUrl.protocol === "http:" &&
      (resourceServerUrl.hostname === "localhost" || resourceServerUrl.hostname === "127.0.0.1"),
  });
}

