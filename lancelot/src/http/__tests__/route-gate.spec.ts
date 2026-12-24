/**
 * RED — Turn 8 boot-gate enforce (security-auth-bruteforce-hardening).
 *
 * END-USER contract: the BE must be physically incapable of booting with an
 * undeclared custom route. Enforcement is construction-time (boot throws),
 * never a lint that can be skipped. Governed routes (factory-branded or
 * legacy registerRoutes-tagged) pass; raw Express registrations must be
 * explicitly declared as opt-outs with a reason, or boot fails with the
 * full census of offenders.
 *
 * RED state pre-implementation: enforceRouteGate does not exist → every test
 * fails at import. Post-implementation: registerRoutes tagging does not exist
 * → test 2 fails first, then everything green.
 */
import { describe, expect, it } from "vitest";
import express, { Router } from "express";
import type { Express } from "express";
import { enforceRouteGate, GOVERNED_ROUTE_TAG } from "../route-gate.js";
import { registerRoutes } from "../define-route.js";
import { rbacHandler } from "../../modules/auth/rbac.middleware.js";
import { Permission } from "@primebrick/sdk";

function buildAppWith(mount: (app: Express) => void): Express {
  const app = express();
  mount(app);
  return app;
}

describe("route-gate — construction-time enforcement", () => {
  it("1. undeclared raw route inside a mounted sub-router throws at gate, naming the offender", () => {
    const app = buildAppWith((a) => {
      const r = Router();
      r.post("/evil", (_req, res) => res.json({}));
      a.use("/api/v1", r);
    });
    expect(() => enforceRouteGate(app, { optOuts: [] })).toThrowError(/evil/);
  });

  it("2. registerRoutes-produced routes pass the gate (governed legacy)", () => {
    const app = buildAppWith((a) => {
      const r = Router();
      registerRoutes(r, [
        {
          method: "get",
          path: "/governed",
          permission: rbacHandler([Permission.PUBLIC]) as never,
          handler: ((_req: unknown, res: { json: (b: unknown) => void }) => res.json({})) as never,
        },
      ]);
      a.use("/api/v1", r);
    });
    expect(() => enforceRouteGate(app, { optOuts: [] })).not.toThrow();
  });

  it("3. factory-branded handlers pass the gate", () => {
    const branded = (() => {}) as never;
    (branded as Record<symbol, boolean>)[Symbol.for("primebrick.sdk.factory-route-handler")] = true;
    const app = buildAppWith((a) => {
      const r = Router();
      r.get("/factory-route", branded as never);
      a.use("/api/v1", r);
    });
    expect(() => enforceRouteGate(app, { optOuts: [] })).not.toThrow();
  });

  it("4. declared opt-out raw route passes — the declaration IS the opt-out", () => {
    const app = buildAppWith((a) => {
      const r = Router();
      r.post("/legacy-thing", (_req, res) => res.json({}));
      a.use("/api/v1", r);
    });
    expect(() =>
      enforceRouteGate(app, {
        optOuts: [{ match: "/legacy-thing", reason: "S5 migration pending" }],
      }),
    ).not.toThrow();
  });

  it("5. opt-out without reason is rejected — auditability is mandatory", () => {
    const app = buildAppWith((a) => {
      const r = Router();
      r.post("/x", (_req, res) => res.json({}));
      a.use("/api/v1", r);
    });
    expect(() =>
      enforceRouteGate(app, { optOuts: [{ match: "/x", reason: "" }] }),
    ).toThrowError(/reason/);
  });

  it("6. middleware-only layers (no routes) never violate — cors/parsers pass", () => {
    const app = buildAppWith((a) => {
      a.use((_req, _res, next) => next());
    });
    expect(() => enforceRouteGate(app, { optOuts: [] })).not.toThrow();
  });

  it("7. violation census lists ALL offenders in one throw, not just the first", () => {
    const app = buildAppWith((a) => {
      const r1 = Router();
      r1.post("/first-bad", (_req, res) => res.json({}));
      const r2 = Router();
      r2.get("/second-bad", (_req, res) => res.json({}));
      a.use("/a", r1);
      a.use("/b", r2);
    });
    let message = "";
    try {
      enforceRouteGate(app, { optOuts: [] });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain("first-bad");
    expect(message).toContain("second-bad");
  });

  it("8a. exact opt-out never masks sibling paths — /mcp does not cover /mcp/oauth/token", () => {
    const app = buildAppWith((a) => {
      const r = Router();
      r.post("/mcp", (_req, res) => res.json({}));
      r.post("/mcp/oauth/token", (_req, res) => res.json({}));
      a.use(r);
    });
    expect(() =>
      enforceRouteGate(app, { optOuts: [{ match: "/mcp", reason: "transport" }] }),
    ).toThrowError(/oauth[/]token/);
  });

  it("8b. trailing-star opt-out prefix-matches wildcard surfaces", () => {
    const app = buildAppWith((a) => {
      const r = Router();
      r.all("/svc/:code/rest", (_req, res) => res.json({}));
      a.use(r);
    });
    expect(() =>
      enforceRouteGate(app, { optOuts: [{ match: "/svc/*", reason: "proxy surface" }] }),
    ).not.toThrow();
  });

  it("8. governed tag is a well-known symbol exported for registerRoutes", () => {
    expect(typeof GOVERNED_ROUTE_TAG).toBe("symbol");
  });
});
