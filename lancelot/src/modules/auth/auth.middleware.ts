/**
 * Authentication middleware — populates `req.user` for every request that
 * passes through it.
 *
 * This is a thin Express wrapper around the SDK's verifyAuth() function.
 * The SDK handles JWT verification (STANDALONE mode) or gateway header
 * verification (GATEWAY mode), user resolution, and permission expansion.
 *
 * The BE operates in STANDALONE mode — it receives a raw JWT, verifies it
 * via OIDC discovery, resolves the IDP subject to an internal UUID, and
 * expands roles to permissions. The resulting AuthUser is attached to
 * req.user and mirrored into AsyncLocalStorage for DAL audit fields.
 *
 * For proxy forwarding to microservices, the raw access token is captured
 * on req.rawAccessToken (STANDALONE mode only).
 */

import type { Request, Response, NextFunction, RequestHandler } from "express";
import { ForbiddenError, UnauthorizedError } from "../../http/api-errors.js";
import {
  verifyAuth,
  getAuthConfig,
  runWithSession,
  buildAuthUser,
  expandPermissions,
  type Session,
  type AuthUser,
  type AuthPorts,
  type AuthConfig,
  AuthError,
} from "@primebrick/sdk";
import { HttpHeaderProvider } from "@primebrick/sdk";
import { DomainUserResolverPort, DomainRoleMappingPort } from "./sdk-auth-ports.js";
import { getOryConfig } from "./services/ory/ory-config.js";
import { getEdgeConfig } from "./services/ory/edge-config.js";
import { oryIntrospect } from "./services/ory/ory-login.orchestrator.js";
import { createLocalJWKSet, jwtVerify } from "jose";

// Cached port instances — created once at startup
let userResolverPort: DomainUserResolverPort | null = null;
let roleMappingPort: DomainRoleMappingPort | null = null;

/**
 * Initialize auth ports. Called once at application startup.
 */
export function initAuthPorts(): void {
  userResolverPort = new DomainUserResolverPort();
  roleMappingPort = new DomainRoleMappingPort();
}

/**
 * Load role mappings into memory at startup.
 * This should be called at application startup.
 */
export async function loadRoleMappings(): Promise<void> {
  if (!roleMappingPort) {
    initAuthPorts();
  }
  await roleMappingPort!.loadAllMappings();
}

/**
 * Clear the role mapping cache (useful for testing or hot-reload).
 */
export function clearRoleMappingCache(): void {
  roleMappingPort = null;
}

/**
 * Get the current auth ports (user resolver + role mapping).
 * Returns null if ports have not been initialized yet.
 * Used by the MCP module to share the same port instances.
 */
export function getAuthPorts(): AuthPorts | null {
  if (!userResolverPort || !roleMappingPort) return null;
  return {
    resolveInternalUuid: (input) => userResolverPort!.resolveInternalUuid(input),
    getRoleMapping: (role) => roleMappingPort!.getRoleMapping(role),
    resolveUserLocale: async (uuid) => (await userResolverPort!.resolveUserLocale?.(uuid)) ?? null,
  };
}

/**
 * Ory-engine token validation — the dev-topology path (E2.1, ledgered
 * 2026-12-29 in iam-ory-replaces-casdoor.md). Uses LIVE INTROSPECTION — the
 * same primitive the edge contract ratifies for the browser plane
 * (R-IAM-10: user revocation must bite instantly) — because the frontier
 * that will own this validation (E3) is not yet in the dev browser path.
 * The end-state is attestation-only validation at lancelot; this path is
 * marked dev-topology and retires when the frontier lands.
 *
 * The downstream composition mirrors the SDK's verifyStandalone exactly:
 * resolve the idp subject to the internal uuid, expand roles to permissions,
 * build the same AuthUser shape — the pipeline downstream stays engine-ignorant.
 * Identity facts (roles, names) come from the LOCAL user_profile — the
 * platform master record — never from token claims.
 */
async function verifyOryIntrospection(
  req: Request,
  oryCfg: NonNullable<Awaited<ReturnType<typeof getOryConfig>>>,
  ports: AuthPorts,
): Promise<AuthUser> {
  let token = "";
  const authHeader = req.headers["authorization"];
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    token = authHeader.slice(7).trim();
  }
  if (!token && req.cookies?.pb_at) {
    token = req.cookies.pb_at;
  }
  if (!token) {
    throw new UnauthorizedError("Authentication required - please provide a valid token via Bearer header or cookie", {
      internal_code: "AUTH_TOKEN_MISSING",
    });
  }

  const intro = await oryIntrospect(token, oryCfg);
  if (!intro?.active || !intro.sub) {
    throw new UnauthorizedError("Invalid or expired access token", { internal_code: "AUTH_TOKEN_INVALID" });
  }

  return composeOryAuthUser(intro.sub, token, ports);
}

/**
 * Downstream composition shared by every ory-world validation path (E2.1
 * introspection interim, E3.1 edge attestation): resolve the idp subject to
 * the internal uuid, load identity facts from the LOCAL user_profile master
 * record (never token claims), expand roles to permissions, build the same
 * AuthUser shape — the pipeline downstream stays validation-ignorant.
 */
async function composeOryAuthUser(sub: string, token: string, ports: AuthPorts): Promise<AuthUser> {
  const internalUuid = await ports.resolveInternalUuid({
    idp_code: sub,
    email: null,
    display_name: null,
    idp_org: undefined,
    idp_username: undefined,
  });

  // Identity facts from the local master record — roles included. The profile
  // row is entity-cached (5min), so the hot path cost is bounded.
  const { getUserService } = await import("./services/user.service.js");
  const profile = await getUserService().getByUuid(internalUuid);
  const profileRoles = ((profile?.roles ?? []) as unknown as Array<{ name: string }>).map((r) => r.name);

  const { patterns, isAdmin } = await expandPermissions(profileRoles, ports.getRoleMapping);
  const user = buildAuthUser(
    internalUuid,
    {
      idp_code: sub,
      email: profile?.email ?? null,
      name: profile?.display_name ?? null,
      roles: profileRoles,
      idp_org: profile?.idp_org ?? null,
      idp_username: profile?.idp_username ?? null,
    },
    new Set(patterns),
    isAdmin,
  );
  user.locale = (await ports.resolveUserLocale?.(internalUuid)) ?? undefined;
  user.raw_access_token = token;
  return user;
}

/**
 * Edge-attestation validation — the frontier end-state (E3.1, R-IAM-1).
 * Lancelot validates ONLY the RS256 attestation minted by the edge: signature
 * against the mesh-distributed public JWKS, issuer byte-exact, expiration.
 * The attestation arrives as an Authorization Bearer header because the edge
 * mutates the request — user cookies are INERT here by construction and are
 * never read on this path (contract §4: pass-through is a deploy-time
 * property, never the boundary). Offline validation is correct for the
 * attestation itself: it is short-lived (1h ttl aligned D4) and the LIVE
 * revocation check already happened at the edge through introspection
 * (R-IAM-10) — the liveliness is a property of the chain, not of this leg.
 */
const edgeJwksCache = new Map<string, ReturnType<typeof createLocalJWKSet>>();

async function verifyEdgeAttestation(
  req: Request,
  edgeCfg: NonNullable<Awaited<ReturnType<typeof getEdgeConfig>>>,
  ports: AuthPorts,
): Promise<AuthUser> {
  const authHeader = req.headers["authorization"];
  if (!authHeader || !authHeader.toLowerCase().startsWith("bearer ")) {
    throw new UnauthorizedError(
      "Authentication required - edge attestation missing",
      { internal_code: "AUTH_TOKEN_MISSING" },
    );
  }
  const token = authHeader.slice(7).trim();

  const cacheKey = JSON.stringify(edgeCfg.jwks);
  let jwks = edgeJwksCache.get(cacheKey);
  if (!jwks) {
    jwks = createLocalJWKSet(edgeCfg.jwks as never);
    edgeJwksCache.set(cacheKey, jwks);
  }

  let payload;
  try {
    const result = await jwtVerify(token, jwks, { issuer: edgeCfg.issuer_url });
    payload = result.payload;
  } catch {
    throw new UnauthorizedError("Invalid or expired edge attestation", { internal_code: "AUTH_TOKEN_INVALID" });
  }

  if (!payload.sub) {
    throw new UnauthorizedError("Edge attestation carries no subject", { internal_code: "AUTH_TOKEN_INVALID" });
  }

  return composeOryAuthUser(payload.sub, token, ports);
}

/**
 * Build the route-attachable middleware. We use a factory so the caller can
 * compose `authMiddleware()` once at boot and reuse it across mounts.
 */
export function authMiddleware(): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      // Fail closed while role mappings are not yet loaded
      if (!roleMappingPort || !userResolverPort) {
        throw new ForbiddenError(
          "Role mappings not loaded yet (database may be unavailable).",
          { internal_code: "AUTH_ROLE_MAPPINGS_NOT_LOADED" }
        );
      }

      const cfg = await getAuthConfig();
      const ports: AuthPorts = {
        resolveInternalUuid: (input) => userResolverPort!.resolveInternalUuid(input),
        getRoleMapping: (role) => roleMappingPort!.getRoleMapping(role),
        resolveUserLocale: async (uuid) => (await userResolverPort!.resolveUserLocale?.(uuid)) ?? null,
      };

      const headers = new HttpHeaderProvider(req);

      // For STANDALONE mode, also check the cookie (Express-specific)
      // The SDK's verifyAuth reads from HeaderProvider, which only reads headers.
      // We need to inject the cookie token into the header if the Authorization header is missing.
      if (cfg.mode === "STANDALONE" as const) {
        const authHeader = req.headers["authorization"];
        if (!authHeader && req.cookies?.access_token) {
          // Inject the cookie token as a Bearer header for the SDK to find
          req.headers["authorization"] = `Bearer ${req.cookies.access_token}`;
        }
      }

      let user: AuthUser;
      // Engine selection: the ory chain validates by live introspection
      // (dev-topology path); the casdoor path is byte-unchanged OIDC discovery.
      // Frontier selection: edge rows present = an edge stands in front of
      // this deployment — ONLY attestations validate (R-IAM-1), user tokens
      // are inert. Absent rows = no frontier: interim paths unchanged.
      const edgeCfg = await getEdgeConfig();
      const oryCfg = edgeCfg ? null : await getOryConfig();
      if (edgeCfg) {
        user = await verifyEdgeAttestation(req, edgeCfg, ports);
      } else if (oryCfg) {
        user = await verifyOryIntrospection(req, oryCfg, ports);
      } else {
        try {
          user = await verifyAuth(new HttpHeaderProvider(req), cfg, ports);
        } catch (err) {
          if (err instanceof AuthError) {
            throw new UnauthorizedError(err.message, { internal_code: err.internal_code });
          }
          throw err;
        }
      }

      req.user = user;
      // Capture raw access token for proxy forwarding (STANDALONE mode only)
      if (user.raw_access_token) {
        req.rawAccessToken = user.raw_access_token;
      }

      // Mirror the user into AsyncLocalStorage so DAL / services downstream
      // can call `requireActor()` without receiving the actor through every
      // method signature. The store dies with the request's async chain.
      const session: Session = {
        actor: user.id,
        roles: user.roles,
        idpCode: user.idp_code,
        idpOrg: user.idp_org,
        idpUsername: user.idp_username,
        clientSessionId:
          typeof req.headers["x-client-session"] === "string"
            ? (req.headers["x-client-session"] as string)
            : undefined,
      };
      runWithSession(session, () => next());
    } catch (err) {
      next(err);
    }
  };
}
