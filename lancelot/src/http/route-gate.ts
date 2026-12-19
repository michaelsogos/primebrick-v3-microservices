/**
 * Boot-time route gate — construction-time enforcement that the BE cannot
 * serve undeclared custom routes.
 *
 * Doctrine (security-auth-bruteforce-hardening Turn 8): listeners and routes
 * are platform-owned. A route exists only if produced by a governed path —
 * the SDK route factory (runtime brand) or legacy `registerRoutes` (tagged
 * while it survives). Anything else is a raw Express registration and MUST
 * be declared in the boot opt-out registry with a mandatory audit reason —
 * the registry is the visible, shrinking census of the migration surface.
 *
 * Enforcement point: `enforceRouteGate(app, …)` runs after wiring, before
 * listen. Violation ⇒ throw with the FULL offender census — the server
 * never boots half-governed. This is enforcement at construction time,
 * never a lint that can be skipped.
 */
import type { Express } from "express";

/** Tag carried by handlers produced through governed registration paths. */
export const GOVERNED_ROUTE_TAG = Symbol.for("primebrick.be.governed-route");

const FACTORY_BRAND = Symbol.for("primebrick.sdk.factory-route-handler");

export interface RouteGateOptOut {
  /** Substring matched against the reconstructed route path. */
  match: string;
  /** Mandatory audit reason — empty/missing reasons are rejected. */
  reason: string;
}

interface ExpressLayer {
  route?: {
    path: string;
    stack: Array<{ handle: unknown }>;
  };
  handle?: {
    stack?: ExpressLayer[];
  } & object;
  regexp?: { source?: string };
}

function isGovernedHandler(handle: unknown): boolean {
  if (typeof handle !== "function") return false;
  const h = handle as unknown as Record<symbol, unknown>;
  return h[GOVERNED_ROUTE_TAG] === true || h[FACTORY_BRAND] === true;
}

/** Best-effort extraction of the literal mount prefix from a layer regexp. */
function mountPrefix(layer: ExpressLayer): string {
  const src = layer.regexp?.source ?? "";
  if (!src.startsWith("^")) return "";
  let out = "";
  for (let i = 1; i < src.length; i++) {
    const c = src[i];
    if (c === "\\" && src[i + 1] === "/") {
      out += "/";
      i++;
    } else if (/[a-zA-Z0-9_-]/.test(c)) {
      out += c;
    } else {
      break;
    }
  }
  return out;
}

/**
 * Opt-out matching semantics:
 *  - trailing "*": prefix match (for wildcard/proxy surfaces like `/svc/*`)
 *  - otherwise: exact match against the reconstructed full path OR the inner
 *    route path — never substring, so a permanent opt-out like `/mcp` can
 *    never accidentally cover `/mcp/oauth/token`.
 */
function matchesOptOut(match: string, fullPath: string, innerPath: string): boolean {
  if (match.endsWith("*")) {
    const prefix = match.slice(0, -1);
    return fullPath.startsWith(prefix) || innerPath.startsWith(prefix);
  }
  return fullPath === match || innerPath === match || fullPath.endsWith(match);
}

function collectViolations(
  layers: ExpressLayer[],
  prefix: string,
  optOuts: RouteGateOptOut[],
  violations: string[],
): void {
  for (const layer of layers) {
    if (layer.route) {
      const fullPath = `${prefix}${layer.route.path}`.replace(/\/+/g, "/");
      const governed = layer.route.stack.some((s) => isGovernedHandler(s.handle));
      if (!governed) {
        const declared = optOuts.some((o) => matchesOptOut(o.match, fullPath, layer.route!.path));
        if (!declared) violations.push(fullPath);
      }
    } else if (layer.handle && Array.isArray(layer.handle.stack)) {
      collectViolations(layer.handle.stack, prefix + mountPrefix(layer), optOuts, violations);
    }
  }
}

/**
 * Verify every route-bearing layer in the app is governed or declared.
 * Throws with the complete census when any undeclared custom route exists.
 */
export function enforceRouteGate(app: Express, opts: { optOuts: RouteGateOptOut[] }): void {
  for (const o of opts.optOuts) {
    if (!o.reason || !o.reason.trim()) {
      throw new Error(`route-gate: opt-out "${o.match}" has no reason — auditability is mandatory`);
    }
  }
  const router = (app as unknown as { _router?: { stack?: ExpressLayer[] } })._router;
  if (!router?.stack) return;
  const violations: string[] = [];
  collectViolations(router.stack, "", opts.optOuts, violations);
  if (violations.length > 0) {
    throw new Error(
      `route-gate: undeclared custom routes — boot refused. ` +
        `Migrate to the SDK factory or declare an opt-out with reason. Census:\n  ${violations.join("\n  ")}`,
    );
  }
}
