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
import { ApiError, ForbiddenError, UnauthorizedError } from "../../http/api-errors.js";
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
  AuthError, extJsonStringify} from "@primebrick/sdk";
import { HttpHeaderProvider } from "@primebrick/sdk";
import { DomainUserResolverPort, DomainRoleMappingPort } from "./sdk-auth-ports.js";
import { getOryConfig } from "./services/ory/ory-config.js";
import { getEdgeConfig } from "./services/ory/edge-config.js";
import { oryIntrospect } from "./services/ory/ory-login.orchestrator.js";
import { PRIMEBRICK_API_AUDIENCE } from "./services/machine-profile.service.js";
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

  return composeOryAuthUser(intro.sub, token, ports, { client_id: intro.client_id, aud: intro.aud });
}

/**
 * Bearer verification for tokens minted to FOREIGN oauth clients — MCP
 * DCR-registered third-party clients and machine credentials share one
 * truth: the token is never an edge attestation (attestations are minted
 * for the platform login client only), so live introspection is the
 * correct validation in EVERY frontier topology. The composition is the
 * canonical one — audience law (R-IAM-7), subject-class discrimination
 * (R3.2), identity facts from the local master record. Exported for the
 * MCP module token verifier; the middleware's own ory-interim path below
 * is the same composition with the token extracted from the request.
 */
export async function verifyForeignBearerToken(token: string, ports: AuthPorts): Promise<AuthUser> {
  const oryCfg = await getOryConfig();
  if (!oryCfg) {
    throw new UnauthorizedError("Ory identity stack is not configured", { internal_code: "AUTH_STACK_MISCONFIGURED" });
  }
  const intro = await oryIntrospect(token, oryCfg);
  if (!intro?.active || !intro.sub) {
    throw new UnauthorizedError("Invalid or expired access token", { internal_code: "AUTH_TOKEN_INVALID" });
  }
  return composeOryAuthUser(intro.sub, token, ports, { client_id: intro.client_id, aud: intro.aud });
}

/**
 * R-IAM-7 semantic enforcement (R3.5-B, ratified strict 2026-12-30) — the
 * audience law of the frontier, intrinsic and always-on: a token is valid
 * for this surface only if it was emitted FOR this surface. The canonical
 * resource-id must be present — missing/empty dies exactly like alien.
 * Uniform across subject classes: machines carry it by integrator contract
 * (the audience parameter at mint), persons by transparent consent
 * injection in the login orchestration. This is authorization, never
 * authentication — it lives here and never in the edge because the edge is
 * replaceable and this law is not (R-IAM-7). Rollout note: tokens emitted
 * before the strict law carry aud=[] and die at first validation — the
 * operator-visible effect is one forced re-login per session, never data
 * loss.
 */
function enforceAudienceBinding(aud: string[] | string | undefined): void {
  const list = aud === undefined ? [] : Array.isArray(aud) ? aud : [aud];
  if (!list.includes(PRIMEBRICK_API_AUDIENCE)) {
    throw new UnauthorizedError("Token audience is not bound to this resource", {
      internal_code: "AUTH_TOKEN_ALIEN_AUDIENCE",
    });
  }
}

/**
 * MACHINE composition (R3.2) — the registry-gated identity. The OAuth
 * semantics measured live: a client_credentials token carries
 * sub === client_id — the machine acts on its own behalf. The law here is
 * pre-registration, never JIT: a client nobody provisioned is rejected
 * fail-closed and NOTHING is written anywhere — the ghost-user defect
 * (measured RED-era: a null-everything user_profiles row auto-stamped by
 * itself) dies in this branch. Revocation/expiration are registry truths
 * re-read per request (the lookup is deliberately uncached).
 */
async function composeMachineAuthUser(clientId: string, token: string): Promise<AuthUser> {
  const { getMachineProfileService } = await import("./services/machine-profile.service.js");
  const machine = await getMachineProfileService().findByHydraClientId(clientId);
  if (!machine) {
    throw new UnauthorizedError("Machine not registered", { internal_code: "AUTH_MACHINE_NOT_REGISTERED" });
  }
  if (machine.is_active !== true) {
    throw new UnauthorizedError("Machine is revoked", { internal_code: "AUTH_MACHINE_REVOKED" });
  }
  if (machine.expires_at && new Date(machine.expires_at).getTime() < Date.now()) {
    throw new UnauthorizedError("Machine registration expired", { internal_code: "AUTH_MACHINE_EXPIRED" });
  }

  return {
    id: `machine:${machine.uuid}`,
    idp_code: clientId,
    email: null,
    name: machine.name,
    roles: [],
    // machine grants live directly on the registry row — the same pattern
    // grammar users carry through roles, never role expansion. is_system
    // machines carry the wildcard grant exactly like the static-key world.
    permissions: new Set(machine.is_system === true ? ["*"] : (machine.permissions ?? [])),
    isAdmin: false,
    isSystem: machine.is_system === true,
    idp_org: null,
    idp_username: null,
    raw_access_token: token,
  };
}

/**
 * Downstream composition shared by every ory-world validation path (E2.1
 * introspection interim, E3.1 edge attestation): resolve the idp subject to
 * the internal uuid, load identity facts from the LOCAL user_profile master
 * record (never token claims), expand roles to permissions, build the same
 * AuthUser shape — the pipeline downstream stays validation-ignorant.
 *
 * R3.2 discrimination: `sub === client_id` is the machine-plane OAuth
 * semantics (measured live on the wire) — the token subject IS the client
 * itself. Machines NEVER enter this user composition: they compose through
 * the registry gate above. `client_id` absent (a legacy/misconfigured
 * attestation) degrades to the people path — the edge template post-R3.3
 * always emits it, so absence is a deploy-time anomaly, never a machine
 * bypass: a machine token WITHOUT client_id in the attestation simply
 * fails the people path (its sub is no kratos identity and JIT for a
 * non-person sub is the defect this design kills — accept the legacy
 * degradation only for genuinely-person tokens).
 */
async function composeOryAuthUser(
  sub: string,
  token: string,
  ports: AuthPorts,
  ctx?: { client_id?: string; aud?: string[] | string },
): Promise<AuthUser> {
  enforceAudienceBinding(ctx?.aud);
  if (ctx?.client_id && sub === ctx.client_id) {
    return composeMachineAuthUser(ctx.client_id, token);
  }
  // Fail-closed resolution on the local master record (W2 hardening). The
  // casdoor-era JIT provisioning inside resolveInternalUuid would RESURRECT
  // a deleted user — the find excludes tombstones, the miss falls through to
  // provisioning, and the dead identity walks back in with a fresh row. In
  // the ory era profiles are provisioned by the admin plane (W0), so a token
  // whose subject owns no live profile is a dead session, never a sign-up.
  const { getUserService } = await import("./services/user.service.js");
  const profile = await getUserService().getByIdpCode(sub);
  if (!profile) {
    throw new UnauthorizedError("The identity has no live platform profile", { internal_code: "AUTH_SUBJECT_UNKNOWN" });
  }
  if (profile.suspended_at) {
    throw new UnauthorizedError("The user is suspended", { internal_code: "AUTH_USER_SUSPENDED" });
  }
  const internalUuid = profile.uuid;
  const profileRoles = ((profile.roles ?? []) as unknown as Array<{ name: string }>).map((r) => r.name);

  const { patterns, isAdmin } = await expandPermissions(profileRoles, ports.getRoleMapping);
  const user = buildAuthUser(
    internalUuid,
    {
      idp_code: sub,
      email: profile.email ?? null,
      name: profile.display_name ?? null,
      roles: profileRoles,
      idp_org: profile.idp_org ?? null,
      idp_username: profile.idp_username ?? null,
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

/**
 * Offline attestation validation shared by BOTH frontier transports
 * (decision and injected — plan incident section §5: one machinery, two
 * transports). RS256 signature against the mesh-distributed public JWKS,
 * issuer byte-exact, expiration. Returns the validated payload.
 */
async function validateAttestationToken(
  token: string,
  edgeCfg: NonNullable<Awaited<ReturnType<typeof getEdgeConfig>>>,
) {
  const cacheKey = extJsonStringify(edgeCfg.jwks);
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
  return payload;
}

/**
 * Decision-delegated verification — the SUPPLIED topology end-state (R1
 * remediation of the E3.1 topology incident, 2026-12-29). The browser talks
 * ONLY to Lancelot; Lancelot is the first application hop (rate limiting
 * already ran upstream in the pipeline). For authenticated routes Lancelot
 * delegates the verification to the oathkeeper decision API BEHIND it —
 * server-to-server, in-network — forwarding the raw user credential exactly
 * as received. Oathkeeper owns every verification logic (it knows how to
 * call hydra/kratos: live introspection per request — R-IAM-10 preserved,
 * revocation bites on the very next request). The 200 verdict carries a
 * freshly minted RS256 attestation in the response authorization header
 * (platform fact measured 2026-12-29: in decision mode the id_token mutator
 * materializes into the response, never into a forwarded request — there is
 * no forwarding). Lancelot validates ONLY that attestation offline — it
 * never introspects, never validates user credentials itself.
 *
 * Fail-closed doctrine: decision unreachable/5xx = 503 honest (never a
 * silent pass, never a misattributed 401); verdict 200 without attestation
 * material = edge/lancelot route-table disagreement — a misconfiguration,
 * thrown loud, never half-authenticated.
 */
async function verifyOryDecision(
  req: Request,
  edgeCfg: NonNullable<Awaited<ReturnType<typeof getEdgeConfig>>> & { decision_url: string },
  ports: AuthPorts,
): Promise<AuthUser> {
  const path = req.originalUrl.split("?")[0];
  const fwdHeaders: Record<string, string> = {};
  if (typeof req.headers.cookie === "string") fwdHeaders.cookie = req.headers.cookie;
  if (typeof req.headers.authorization === "string") fwdHeaders.authorization = req.headers.authorization;

  let res: globalThis.Response;
  try {
    res = await fetch(`${edgeCfg.decision_url}/decisions${path}`, {
      method: req.method,
      headers: fwdHeaders,
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    throw new ApiError(
      "about:blank",
      "Frontier verifier unavailable",
      503,
      "The authentication decision service did not answer — failing closed.",
      { internal_code: "AUTH_FRONTIER_UNAVAILABLE" },
    );
  }

  if (res.status === 401 || res.status === 403) {
    throw new UnauthorizedError("Invalid or expired access token", { internal_code: "AUTH_TOKEN_INVALID" });
  }
  if (!res.ok) {
    throw new ApiError(
      "about:blank",
      "Frontier verifier error",
      503,
      `The authentication decision service answered ${res.status} — failing closed.`,
      { internal_code: "AUTH_FRONTIER_UNAVAILABLE" },
    );
  }

  const minted = res.headers.get("authorization");
  if (!minted || !minted.toLowerCase().startsWith("bearer ")) {
    throw new ApiError(
      "about:blank",
      "Frontier misconfigured",
      500,
      "The decision service granted access without minting the attestation — route-table disagreement, refusing to half-authenticate.",
      { internal_code: "AUTH_FRONTIER_MISCONFIGURED" },
    );
  }
  const token = minted.slice(7).trim();
  const payload = await validateAttestationToken(token, edgeCfg);
  return composeOryAuthUser(payload.sub!, token, ports, {
    client_id: payload.client_id as string | undefined,
    aud: payload.aud as string[] | string | undefined,
  });
}

/**
 * Edge-attestation validation — the ENTERPRISE BYO-edge transport (the
 * customer gateway stands in front by its own infrastructure choice and
 * injects the attestation into the request). Same offline validation as the
 * decision transport — one machinery, two transports. In this transport
 * user cookies are INERT here by construction and are never read.
 */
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
  const payload = await validateAttestationToken(token, edgeCfg);
  return composeOryAuthUser(payload.sub!, token, ports, {
    client_id: payload.client_id as string | undefined,
    aud: payload.aud as string[] | string | undefined,
  });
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
      // Frontier selection (R1 remediation, plan incident section §5):
      // edge rows + decision_url = SUPPLIED topology — Lancelot delegates
      // verification to the oathkeeper decision API behind it, validates
      // only the returned attestation offline. Edge rows without
      // decision_url = ENTERPRISE BYO-edge — the customer gateway injects
      // the attestation. Absent rows = no frontier: interim paths unchanged
      // (the ory chain validates by live introspection — dev-interim,
      // retires here; the casdoor path is byte-unchanged OIDC discovery).
      const edgeCfg = await getEdgeConfig();
      const oryCfg = edgeCfg ? null : await getOryConfig();
      if (edgeCfg?.decision_url) {
        user = await verifyOryDecision(req, { ...edgeCfg, decision_url: edgeCfg.decision_url }, ports);
      } else if (edgeCfg) {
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
