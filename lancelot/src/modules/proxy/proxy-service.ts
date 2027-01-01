/**
 * Generic microservice proxy — forwards HTTP requests to any registered
 * microservice via the service registry.
 *
 * URL pattern: /svc/:serviceCode/api/v1/... → {base_url}/api/v1/... (path forwarded verbatim)
 *
 * The proxy:
 *   1. Authenticates the caller (via rbacHandler([AUTHENTICATED_USER]) on the route)
 *   2. Looks up all instances for the service code from the DB
 *   3. Filters to only status='online' instances
 *   4. If 0 online + some going_live → RFC 7807 503 (service degraded)
 *      If 0 online + 0 going_live → RFC 7807 502 (service offline)
 *   5. Round-robins among online instances
 *   6. Serializes the resolved AuthUser into headers (GATEWAY-RESOLVED mode)
 *   7. Forwards the HTTP method + path + body + auth headers
 *   8. Returns the microservice response (status + body + headers)
 *
 * Error handling:
 *   - US microservices return RFC 7807 Problem Details JSON for all errors.
 *   - The proxy passes the RFC error body through as-is — the FE already
 *     knows how to parse RFC 7807 (pushNotification auto-detects it).
 *   - The proxy logs all non-2xx US responses to the BE console with full
 *     detail, so the BE logs show the source error from the US.
 *   - If the US is unreachable (network error), the proxy returns its own
 *     RFC 7807 502 Bad Gateway.
 */

import { extJsonStringify, extJsonParse, logger,
  internalFetch,
  getInstanceId,
} from "@primebrick/sdk";
import type { Request, Response } from "express";
import {
  getAuthConfig,
  serializeAuthUserToHeaders,
} from "@primebrick/sdk";
import { backendIdentityHeaders } from "./backend-identity.js";
import { OrganizationsService } from "../auth/services/organizations.service.js";
import { TeamMembershipResolutionService } from "../auth/services/team-membership-resolution.service.js";
import { ServiceRegistryService, type ServiceRegistryEntry } from "../system/service-registry.service.js";

// Round-robin counters (in-memory, per process, per service code)
const rrCounters = new Map<string, number>();

/**
 * Lane coherence (prime-hosting-edge ratified design): when the gateway is
 * itself a lane-born instance, unpinned /svc traffic prefers the online
 * replicas carrying the SAME lane suffix — the browser of a lane must never
 * round-robin into the fleet's older code. Zero configuration: the identity
 * speaks, exactly like every brick.
 *
 * The instance-id grammar is `<brick>-<slug>` for lane instances (cmdLane
 * passes --hostname by construction) and the bare brick/host name for fleet
 * ones — the lane suffix is whatever follows the FIRST dash. Brick codes
 * never contain dashes (fleet naming measured across the mesh), so the
 * split is unambiguous. A bare-host boot carries a random hex suffix
 * (`host-a1b2c3d4`) — it extracts a spurious "lane" that matches nothing,
 * degrading to the full pool: exact pre-feature behavior by construction.
 *
 * Matching uses the instance-id TAIL (`endsWith('-<slug>')`): fleet replicas
 * carry bare names without dashes, so no fleet instance can ever false-match
 * a lane suffix.
 */
function ownLaneSuffix(): string | null {
  const id = getInstanceId();
  const dash = id.indexOf("-");
  return dash > 0 ? id.slice(dash + 1) : null;
}

/**
 * Header allowlist forwarded FE→US by the proxy (closed by default —
 * anything not listed is dropped, so a client cannot smuggle arbitrary
 * headers into a microservice).
 *
 * - x-mfa-action-authorization: MFA step-up token for US-side enforcement
 * - if-none-match / if-match:   conditional requests (ETag caching)
 * - x-request-id:               E2E correlation (generated here if absent)
 * - accept-language:            client locale hint
 * - x-client-session:           FE tab session — stamped on change markers
 *                               (`changed_by_session`) so another tab of the
 *                               same user is treated as a foreign writer
 * - x-forwarded-*:              client network context for US audit logs
 * - x-forwarded-user-agent:     original client UA (the outbound User-Agent
 *                               is the BE's own service identity, not the
 *                               browser's — B11)
 */
const FORWARDED_REQUEST_HEADERS = [
  "x-mfa-action-authorization",
  "if-none-match",
  "if-match",
  "x-request-id",
  "accept-language",
  "x-client-session",
  // Content negotiation is the client's own declaration — a transparent
  // proxy never second-guesses it. Without this hop the upstream SSE
  // Accept-guard (rpc-router) can never see the real client intent.
  "accept",
  // x-pb-instance-pin: the proxy CONSUMES the pin for exact routing but
  // must also FORWARD it (arch-dynamic-port-fabric S7) — the brick
  // captures its presence to activate the pin-chain propagation on every
  // outbound publish of the request chain. The routing answer and the
  // chain activation are the same signal, never two.
  "x-pb-instance-pin",
] as const;

/** Response headers forwarded US→FE (in addition to status + body). */
// content-length MUST ride the hop verbatim: for HEAD responses the body is
// empty by definition and Express res.send would otherwise stamp length 0,
// corrupting the one header HeadObject exists for. bodied responses carry the
// same value either way (byte-exact passthrough), so this is never a regression.
// x-conversation-uuid: the ai chat continuity contract — a service-stamped
// correlation header the client must echo back; dropping it in the hop
// silently orphans one conversation per user message.
const FORWARDED_RESPONSE_HEADERS = ["content-type", "etag", "content-disposition", "content-length", "x-conversation-uuid"] as const;

/**
 * Build the outbound headers for a proxied request:
 * allowlisted client headers + `x-forwarded-*` network context +
 * a guaranteed `x-request-id`. Gateway auth headers are spread on top
 * by the caller.
 */
export function buildProxyRequestHeaders(req: Request): Record<string, string> {
  // Byte-transparency contract (doc proxy.mdx "passed back verbatim"): the
  // client's real content-type survives the hop — binary uploads must never
  // be masked as JSON. JSON stays the default for bodiless/legacy calls.
  const clientContentType = req.headers["content-type"];
  const headers: Record<string, string> = {
    "Content-Type": typeof clientContentType === "string" && clientContentType.length > 0 ? clientContentType : "application/json",
  };
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = req.headers[name];
    if (typeof value === "string" && value.length > 0) {
      headers[name] = value;
    }
  }
  headers["x-request-id"] ??= crypto.randomUUID();
  if (req.ip) headers["x-forwarded-for"] = req.ip;
  headers["x-forwarded-proto"] = req.protocol;
  if (req.hostname) headers["x-forwarded-host"] = req.hostname;
  // B11 service identity: the outbound User-Agent identifies the BE as the
  // internal caller; the original client UA is kept
  // in x-forwarded-user-agent for US-side audit/observability. No key
  // material ever rides the wire — trust on internal hops is
  // proof-of-possession (arch-internal-trust-and-transports WP-5).
  const clientUa = req.headers["user-agent"];
  if (typeof clientUa === "string" && clientUa.length > 0) {
    headers["x-forwarded-user-agent"] = clientUa;
  }
  // Self-authenticating traffic class (S3 SigV4 — ratified internal-perimeter
  // security model): the signed material MUST survive the hop verbatim or
  // signature verification is impossible by construction. Forwarded exactly
  // as the client sent them: authorization (the signature itself), host
  // (a signed header — canonical reconstruction depends on the exact value),
  // and every x-amz-* header (x-amz-date, x-amz-content-sha256, signed
  // user metadata). Scoped to marked requests only — never leaked into the
  // sessioned traffic path.
  if ((req as unknown as Record<string, unknown>).selfAuthenticating === true) {
    const authz = req.headers["authorization"];
    if (typeof authz === "string" && authz.length > 0) {
      headers["authorization"] = authz;
      // SignedHeaders-driven forwarding — empirically required: the modern AWS
      // SDK signs headers WITHOUT the x-amz- prefix too (amz-sdk-invocation-id,
      // amz-sdk-request — captured in the workspace verifier spec evidence).
      // The client itself declares exactly which headers are signed: forward
      // verbatim those and only those (plus x-amz-* for unsigned auxiliary
      // metadata). Anything signed that the proxy strips makes verification
      // impossible by construction.
      const match = /SignedHeaders=([^,\s]+)/.exec(authz);
      if (match) {
        for (const name of match[1].split(";")) {
          const value = req.headers[name.toLowerCase()];
          if (typeof value === "string" && value.length > 0) {
            headers[name.toLowerCase()] = value;
          }
        }
      }
    }
    const host = req.headers["host"];
    if (typeof host === "string" && host.length > 0) {
      headers["host"] = host;
    }
    for (const [name, value] of Object.entries(req.headers)) {
      if (name.startsWith("x-amz-") && typeof value === "string" && value.length > 0) {
        headers[name] = value;
      }
    }
  }
  Object.assign(headers, backendIdentityHeaders());
  // Case-normalize: JS object keys are case-sensitive but HTTP headers are
  // not — a capital-C `Content-Type` plus a lowercase `content-type` (set by
  // the SignedHeaders loop) would BOTH hit the wire and the receiving node
  // server concatenates duplicates with a comma, corrupting the signed
  // material byte-level. Keys collapse case-insensitively; values are the
  // same client-verbatim strings by construction.
  const normalized: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    normalized[name.toLowerCase()] = value;
  }
  // host is a Fetch-spec forbidden header — undici silently drops it on the
  // outbound hop, so the verbatim client host can NEVER ride as `host`.
  // x-forwarded-host is the transport: for self-authenticating traffic it
  // must carry the RAW host header (port included — the client signed it,
  // port included); the default req.hostname path strips the port.
  if ((req as unknown as Record<string, unknown>).selfAuthenticating === true) {
    const rawHost = req.headers["host"];
    if (typeof rawHost === "string" && rawHost.length > 0) {
      normalized["x-forwarded-host"] = rawHost;
    }
  }
  return normalized;
}

/**
 * Forward a proxied request to the target microservice.
 * Reads serviceCode from req.params, path from req.url.
 */
export async function proxyRequest(req: Request, res: Response): Promise<void> {
  const serviceCode = Array.isArray(req.params.serviceCode) ? req.params.serviceCode[0] : req.params.serviceCode;
  if (!serviceCode) {
    res.status(400).json({
      type: "https://primebrick.io/errors/missing-service-code",
      title: "Missing service code",
      status: 400,
      detail: "Missing serviceCode parameter in proxy path",
      internal_code: "MISSING_SERVICE_CODE",
      severity: "LOW",
    });
    return;
  }

  const allInstances = await new ServiceRegistryService().findAllByCode(serviceCode);

  if (allInstances.length === 0) {
    res.status(404).json({
      type: "https://primebrick.io/errors/service-not-found",
      title: "Service not found",
      status: 404,
      detail: `No microservice registered with code '${serviceCode}'`,
      internal_code: "SERVICE_NOT_FOUND",
      severity: "MEDIUM",
    });
    return;
  }

  const onlineInstances = allInstances.filter((i) => i.status === "online");

  // Migration-failed exemption: a degraded service 503s domain traffic
  // itself, but its db-migration admin surface must stay reachable through
  // the gateway for remediation. Only the migration prefix is forwarded —
  // everything else stays walled off.
  if (onlineInstances.length === 0) {
    const path = req.url.replace(/^\/svc\/[^/]+/, "");
    if (path.startsWith("/api/v1/system/db-migration")) {
      const degraded = allInstances.find((i) => i.status === "migration_failed");
      if (degraded) onlineInstances.push(degraded);
    }
  }

  if (onlineInstances.length === 0) {
    const hasGoingLive = allInstances.some((i) => i.status === "going_live");
    if (hasGoingLive) {
      res.status(503).json({
        type: "https://primebrick.io/errors/service-degraded",
        title: "Service degraded",
        status: 503,
        detail: `Microservice '${serviceCode}' is degraded — no healthy instances available`,
        internal_code: "SERVICE_DEGRADED",
        severity: "HIGH",
      });
    } else {
      res.status(502).json({
        type: "https://primebrick.io/errors/service-offline",
        title: "Service offline",
        status: 502,
        detail: `Microservice '${serviceCode}' is offline — no instances available`,
        internal_code: "SERVICE_OFFLINE",
        severity: "CRITICAL",
      });
    }
    return;
  }

  // Instance pin (arch-dynamic-port-fabric S1): an explicit
  // `x-pb-instance-pin` header forces delivery to exactly one replica —
  // the test/debug/probe door. Pin absent → round-robin unchanged
  // (production semantics). Pin matching no online instance → explicit
  // error, NEVER silent fallback: a test answered by the wrong replica
  // is a false green, worse than a broken one.
  const pin = req.headers["x-pb-instance-pin"];
  let instance: (typeof onlineInstances)[number];
  if (typeof pin === "string" && pin.length > 0) {
    const pinned = onlineInstances.find((i) => i.instance_id === pin);
    if (!pinned) {
      res.status(502).json({
        type: "https://primebrick.io/errors/pin-instance-unavailable",
        title: "Pinned instance unavailable",
        status: 502,
        detail: `Microservice '${serviceCode}' has no online instance '${pin}' — the pin is never silently rerouted`,
        internal_code: "PIN_INSTANCE_UNAVAILABLE",
        severity: "MEDIUM",
      });
      return;
    }
    instance = pinned;
  } else {
    // Lane-aware pool selection: a lane-born gateway prefers the online
    // replicas of its own lane; an empty lane pool falls back to the full
    // set (partial constellations are the norm — the service must simply
    // work). Fleet gateways (no lane suffix) never narrow the pool, so
    // production round-robin semantics are unchanged by construction.
    const lane = ownLaneSuffix();
    let pool = onlineInstances;
    if (lane) {
      const lanePool = onlineInstances.filter((i) => typeof i.instance_id === "string" && i.instance_id.endsWith(`-${lane}`));
      if (lanePool.length > 0) pool = lanePool;
    }
    // Round-robin among the selected pool
    const counter = rrCounters.get(serviceCode) ?? 0;
    instance = pool[counter % pool.length];
    rrCounters.set(serviceCode, counter + 1);
  }

  // Build the target URL: {base_url}{path_after_serviceCode} — every US
  // exposes its governed routes under /api/v1/*, so the path after
  // /svc/:serviceCode is forwarded verbatim (no prefix rewriting).
  const pathAfterService = req.url.replace(/^\/svc\/[^/]+/, "");
  const targetPath = pathAfterService;
  const targetUrl = new URL(targetPath, instance.base_url).toString();

  // Serialize the resolved AuthUser into headers for the microservice (GATEWAY-RESOLVED mode)
  let authHeaders: Record<string, string> = {};
  if (req.user) {
    if (req.user.idp_org && req.user.org_uuid == null) {
      try {
        // GAP-1: resolve the tenant key — organizations.idp_code ↔ user.idp_org.
        // Entity reads are @Cached(300s); a miss stays null (org-less users).
        const org = await new OrganizationsService().resolveByOrgName(req.user.idp_org);
        if (org) req.user.org_uuid = org.uuid;
      } catch (err) {
        // resolution failure must never break the proxy hop, but it is NEVER silent
        logger.warn("org_uuid resolution failed — proxying without tenant key", { err, idp_org: req.user.idp_org });
      }
    }
    if (!req.user.isSystem && req.user.id) {
      try {
        // team membership resolution — same doctrine as org_uuid: resolved
        // once per hop (cached entity reads), serialized into the sealed
        // headers, consumed downstream without cross-schema reads.
        req.user.team_uuids = await new TeamMembershipResolutionService().resolveTeamUuids(req.user.id);
      } catch (err) {
        // resolution failure degrades to team-less — never breaks the hop, never silent
        logger.warn("team_uuids resolution failed — proxying without team membership", { err, user: req.user.id });
      }
    }
    const cfg = await getAuthConfig();
    authHeaders = serializeAuthUserToHeaders(req.user, cfg);
  }

  // Downstream teardown propagation (S-SHARE burn-semantics correctness):
  // the upstream fetch outlives this handler's synchronous span by design,
  // and a client disconnect surfacing BEFORE the upstream response headers
  // would otherwise never be seen — the proxy would keep draining the
  // upstream body into a dead socket and the serving layer's completion
  // stamp would fire for bytes nobody received. The abort controller is
  // armed BEFORE the upstream call so a teardown at any point — before
  // the response, mid-stream, or while backpressure-stalled — cancels the
  // upstream fetch and the US sees its socket die exactly as if the client
  // had been connected to it directly.
  // NB: the teardown signal MUST be the raw socket's close — never
  // `req.on("close")`: in modern node the request-stream close fires when
  // the body has been fully CONSUMED (every upload does exactly that while
  // being buffered for signing), which would abort healthy in-flight
  // upstreams. The socket close is the only unambiguous physical teardown.
  let downstreamGone = false;
  const upstreamAbort = new AbortController();
  req.socket.on("close", () => {
    downstreamGone = true;
    upstreamAbort.abort();
  });

  // Forward the request
  try {
    const fetchOptions: RequestInit = {
      method: req.method,
      headers: {
        ...buildProxyRequestHeaders(req),
        ...authHeaders,
      },
      signal: upstreamAbort.signal,
    };

    if (req.method !== "GET" && req.method !== "HEAD") {
      const ct = String(req.headers["content-type"] ?? "");
      if (ct.includes("json")) {
        fetchOptions.body = extJsonStringify(req.body);
      } else {
        // Binary verbatim: the ext-json parser never consumed non-JSON bodies,
        // so the raw stream is still readable here. Buffered whole because the
        // internal signing contract hashes the entire body — v1 documented
        // constraint, byte-exact end-to-end.
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const raw = Buffer.concat(chunks);
        if (raw.length > 0) fetchOptions.body = raw;
      }
    }

    const response = await internalFetch(targetUrl, fetchOptions);

    // Streaming branch (ai-module-vertical-stream D2): the upstream decides
    // the nature of the response — `text/event-stream` means the route is
    // streaming BY CONSTRUCTION (the US declares `streaming: "sse"`, and
    // only such routes can ever emit this content type), so the proxy pipes
    // chunk-per-chunk instead of buffering. The proxy stays dumb plumbing:
    // it never knows which routes stream, it adapts to the response truth.
    const upstreamContentType = response.headers.get("content-type") ?? "";
    const upstreamDisposition = response.headers.get("content-disposition") ?? "";
    // Attachment streaming (S-SHARE burn-semantics enabler + large-download
    // memory posture): a download is a stream BY CONSTRUCTION exactly like
    // SSE — buffering it whole would (a) memory-bomb the gateway on large
    // files and (b) sever the completion signal chain the share-link burn
    // semantics depend on: the client disconnect MUST propagate upstream as
    // a cancellation, exactly the SSE teardown doctrine.
    const isAttachment = upstreamDisposition.toLowerCase().startsWith("attachment");
    if (response.ok && (upstreamContentType.startsWith("text/event-stream") || isAttachment)) {
      res.writeHead(response.status, {
        "Content-Type": upstreamContentType,
        "Cache-Control": response.headers.get("cache-control") ?? "no-cache, no-transform",
        "X-Accel-Buffering": "no",
        ...(typeof instance.instance_id === "string" ? { "x-pb-served-by": instance.instance_id } : {}),
        ...(isAttachment && upstreamDisposition ? { "Content-Disposition": upstreamDisposition } : {}),
        ...(isAttachment && response.headers.get("content-length") ? { "Content-Length": response.headers.get("content-length")! } : {}),
        ...(response.headers.get("x-conversation-uuid")
          ? { "X-Conversation-UUID": response.headers.get("x-conversation-uuid")! }
          : {}),
      });
      if (!response.body) {
        res.end();
        return;
      }
      // Client disconnect cancels the upstream stream through the shared
      // abort controller armed before the fetch (see above) — the teardown
      // propagates through undici to the US socket no matter when it fires.
      try {
        for await (const chunk of response.body) {
          if (res.writableEnded || downstreamGone) break;
          // Backpressure honesty (S-SHARE): the pipe must throttle to the
          // end-client's consumption — never read upstream eagerly. This is
          // what makes the serving chain completion signal TRUE end-to-end:
          // a stalled client stalls every hop upstream, so a completion
          // stamp at the serving layer really means the bytes were consumed.
          const canContinue = res.write(chunk);
          if (!canContinue) {
            await new Promise<void>((resolve) => {
              res.once("drain", () => resolve());
              req.socket.once("close", () => resolve());
            });
          }
        }
      } catch {
        // Upstream aborted or socket died mid-stream — the stream simply ends.
      }
      if (!res.writableEnded) res.end();
      return;
    }

    const bodyBuf = Buffer.from(await response.arrayBuffer());
    const body = bodyBuf.toString("utf-8");

    // Log non-2xx responses from the US to the BE console with full detail.
    if (!response.ok) {
      let parsedBody: unknown = body;
      try {
        parsedBody = extJsonParse(body);
      } catch {
        // Body is not JSON — log as-is
      }
      logger.error(`${req.method} ${targetUrl} → non-OK response`, { tags: ["proxy", `${response.status}`],
        service_code: serviceCode,
        method: req.method,
        path: req.url,
        us_response: parsedBody,
      });
    }

    // Forward the response status code
    res.status(response.status);

    // Serving-instance observability (lane-coherence wave): every proxied
    // response carries the instance that actually served it. Transport-level
    // routing metadata — same class as the pin header — never sensitive
    // identity. Without it, routing preference is unmeasurable end-user the
    // day fleet and lane converge in code: a lottery you cannot see is a
    // false green waiting to happen.
    if (typeof instance.instance_id === "string") res.setHeader("x-pb-served-by", instance.instance_id);

    // Forward allowlisted response headers (content-type, etag)
    let hasContentType = false;
    for (const name of FORWARDED_RESPONSE_HEADERS) {
      const value = response.headers.get(name);
      if (value) {
        res.setHeader(name, value);
        if (name === "content-type") hasContentType = true;
      }
    }
    if (!hasContentType) {
      res.setHeader("Content-Type", "application/json");
    }

    // Pass the response body through byte-exact — binary downloads corrupt
    // under utf-8. Raw res.end, NEVER res.send: express stamps Content-Length
    // unconditionally from the body length (response.js:198), which destroys
    // HEAD responses (empty body by definition — the upstream length is the
    // one header HeadObject exists for) and second-guesses a transparent
    // proxy's only job. Node strips body bytes on HEAD responses itself.
    res.end(bodyBuf);
  } catch (err) {
    // Downstream teardown is not an error — the client walked away, the
    // upstream abort did its job, and there is nobody left to report to.
    if (downstreamGone) {
      if (!res.writableEnded) res.end();
      return;
    }
    // Network error — US is unreachable
    logger.error(`Failed to reach ${targetUrl}:`, { tags: ["proxy"],
      message: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
      service_code: serviceCode,
      target_url: targetUrl,
    });
    res.status(502).json({
      type: "https://primebrick.io/errors/bad-gateway",
      title: "Bad Gateway",
      status: 502,
      detail: `Microservice '${serviceCode}' is unreachable at ${instance.base_url}`,
      internal_code: "BAD_GATEWAY",
      severity: "HIGH",
    });
  }
}

/**
 * Resolve a service instance for the given service code.
 * Shared logic used by the proxy resolution flow.
 * Returns the chosen online instance or sends an RFC 7807 error and returns null.
 */
async function resolveServiceInstance(
  serviceCode: string,
  res: Response,
  requestPath?: string,
): Promise<ServiceRegistryEntry | null> {
  const allInstances = await new ServiceRegistryService().findAllByCode(serviceCode);

  if (allInstances.length === 0) {
    res.status(404).json({
      type: "https://primebrick.io/errors/service-not-found",
      title: "Service not found",
      status: 404,
      detail: `No microservice registered with code '${serviceCode}'`,
      internal_code: "SERVICE_NOT_FOUND",
      severity: "MEDIUM",
    });
    return null;
  }

  const onlineInstances = allInstances.filter((i) => i.status === "online");

  // Same migration-failed exemption as proxyRequest — remediation surface only.
  if (onlineInstances.length === 0) {
    const path = (requestPath ?? "").replace(/^\/svc\/[^/]+/, "");
    if (path.startsWith("/api/v1/system/db-migration")) {
      const degraded = allInstances.find((i) => i.status === "migration_failed");
      if (degraded) onlineInstances.push(degraded);
    }
  }

  if (onlineInstances.length === 0) {
    const hasGoingLive = allInstances.some((i) => i.status === "going_live");
    if (hasGoingLive) {
      res.status(503).json({
        type: "https://primebrick.io/errors/service-degraded",
        title: "Service degraded",
        status: 503,
        detail: `Microservice '${serviceCode}' is degraded — no healthy instances available`,
        internal_code: "SERVICE_DEGRADED",
        severity: "HIGH",
      });
    } else {
      res.status(502).json({
        type: "https://primebrick.io/errors/service-offline",
        title: "Service offline",
        status: 502,
        detail: `Microservice '${serviceCode}' is offline — no instances available`,
        internal_code: "SERVICE_OFFLINE",
        severity: "CRITICAL",
      });
    }
    return null;
  }

  const counter = rrCounters.get(serviceCode) ?? 0;
  const instance = onlineInstances[counter % onlineInstances.length];
  rrCounters.set(serviceCode, counter + 1);
  return instance;
}
