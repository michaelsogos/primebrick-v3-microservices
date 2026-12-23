/**
 * Bedivere self-check — proves the brick's own wiring is real:
 * the route surface resolves, the DomainService constructs (I/O-free
 * ctor — getDal resolves lazily at first use), and the entity registry
 * carries the entity the db-meta patches create.
 *
 * No DB/NATS needed: these tests exercise construction-time contracts
 * only — the same guarantee `pnpm build` gives, plus spec shape.
 */
import { describe, it, expect } from "bun:test";
import { ConfigEntriesService } from "../modules/config-entries/config-entries.service.js";
import { ENTITY_REGISTRY } from "../domain/entities/registry.js";
import { configEntryRoutes } from "../controllers/http/config-route.js";

// `makeServiceRoutes` pulls builtin entity decls whose construction
// requires the module's owned schema — it flows via
// ServiceRoutesInput.schemas (OWNED_SCHEMAS in src/db/dal.ts), never env.

describe("bedivere wiring", () => {
  it("entity registry carries config_entry", () => {
    const names = ENTITY_REGISTRY.map((e) => e.name);
    expect(names).toContain("ConfigEntryEntity");
  });

  it("DomainService ctors are I/O-free (lazy dal)", () => {
    expect(() => new ConfigEntriesService()).not.toThrow();
  });

  it("route handler carries a built OpenAPI spec (one declaration)", async () => {
    const { bedivereRouteHandler } = await import("../service-routes.js");
    const spec = bedivereRouteHandler.spec as {
      paths?: Record<string, unknown>;
      openapi?: string;
    };
    expect(spec.openapi).toBeDefined();
    const paths = Object.keys(spec.paths ?? {});
    expect(paths.some((p) => p.includes("/entities/config_entry"))).toBe(true);
  });

  it("config entry routes require user auth (none public)", () => {
    for (const r of configEntryRoutes) {
      expect(r.auth ?? "user").toBe("user");
      expect(r.permissions?.length).toBeGreaterThan(0);
    }
  });
});
