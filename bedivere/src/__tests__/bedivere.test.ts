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
import { SecurityAnomaliesService } from "../modules/security/security-anomalies.service.js";
import { bedivereEntityDecls } from "../controllers/http/entities-route.js";
import { securityAnomalyMeta } from "../modules/security/security-anomaly.meta.js";
import { ANOMALY_TYPES, ANOMALY_SEVERITIES } from "../domain/entities/security_anomaly_entity.js";
import { AnomalyReportSchema } from "../controllers/nats-sub/anomaly-report.js";

// `makeServiceRoutes` pulls builtin entity decls whose construction
// requires the module's owned schema — it flows via
// ServiceRoutesInput.schemas (OWNED_SCHEMAS in src/db/dal.ts), never env.

describe("bedivere wiring", () => {
  it("entity registry carries config_entry + security_anomaly", () => {
    const names = ENTITY_REGISTRY.map((e) => e.name);
    expect(names).toContain("ConfigEntryEntity");
    expect(names).toContain("SecurityAnomalyEntity");
  });

  it("security_anomaly wiring: service constructs, decl targets entity+meta", () => {
    expect(() => new SecurityAnomaliesService()).not.toThrow();
    const decl = bedivereEntityDecls.find((d) => d.entityName === "security_anomaly");
    expect(decl).toBeDefined();
    expect(securityAnomalyMeta.entity).toBe("security_anomaly");
    expect(securityAnomalyMeta.entities_ns).toBe("bedivere");
  });

  it("security_anomaly taxonomy closed vocabularies are the ratified seed", () => {
    expect([...ANOMALY_TYPES]).toEqual([
      "MASS_EXPORT", "CREDENTIAL_SPRAYING", "BRUTEFORCE_DISTRIBUTED",
      "SCRAPING_CADENCE", "RATE_LIMIT_DEGRADED", "DATA_BREACH",
    ]);
    expect([...ANOMALY_SEVERITIES]).toEqual(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
  });

  it("security_anomaly decl RBAC: exact bedivere perms, zero sentinels", () => {
    const decl = bedivereEntityDecls.find((d) => d.entityName === "security_anomaly");
    const all = Object.values(decl!.permissions ?? {}).flat();
    expect(all.length).toBeGreaterThan(0);
    for (const perm of all) {
      expect(perm).toMatch(/^bedivere\.security_anomaly\./);
    }
  });

  it("security_anomaly write envelope rejects foreign vocabularies", () => {
    const decl = bedivereEntityDecls.find((d) => d.entityName === "security_anomaly");
    const createBody = decl!.schemas!.createBody as (raw: unknown) => unknown;
    expect(() => createBody({ entity: { anomaly_type: "INVENTED_TYPE" } })).toThrow();
    expect(() => createBody({ entity: { anomaly_type: "MASS_EXPORT" } })).not.toThrow();
    expect(() => createBody({ translations: {}, entity: {} })).toThrow();
  });

  it("openapi spec carries security_anomaly entity paths", async () => {
    const { bedivereRouteHandler } = await import("../service-routes.js");
    const spec = bedivereRouteHandler.spec as { paths?: Record<string, unknown> };
    const paths = Object.keys(spec.paths ?? {});
    expect(paths.some((p) => p.includes("/entities/security_anomaly"))).toBe(true);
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

  it("anomaly-report machine door schema mirrors the wire contract", () => {
    const valid = {
      anomaly_type: "MASS_EXPORT",
      severity: "MEDIUM",
      evidence: { entity: "customer", rows_exported: 398 },
      actor: "user-uuid",
      ip: "10.0.0.1",
      subject: "customer",
      service_code: "crm",
      detected_at: new Date().toISOString(),
    };
    expect(() => AnomalyReportSchema.parse(valid)).not.toThrow();
    // foreign vocabulary rejected at the boundary — never at the db layer
    expect(() => AnomalyReportSchema.parse({ ...valid, anomaly_type: "INVENTED" })).toThrow();
    expect(() => AnomalyReportSchema.parse({ ...valid, severity: "MEH" })).toThrow();
    // detected_at must be a real ISO instant
    expect(() => AnomalyReportSchema.parse({ ...valid, detected_at: "yesterday" })).toThrow();
    // optional dimensions may be absent — detectors report what they know
    const minimal = {
      anomaly_type: "RATE_LIMIT_DEGRADED",
      severity: "LOW",
      evidence: {},
      detected_at: new Date().toISOString(),
    };
    expect(() => AnomalyReportSchema.parse(minimal)).not.toThrow();
  });

  it("anomaly-report schema covers every ratified seed type", () => {
    for (const t of ANOMALY_TYPES) {
      expect(() =>
        AnomalyReportSchema.parse({
          anomaly_type: t,
          severity: "HIGH",
          evidence: {},
          detected_at: new Date().toISOString(),
        }),
      ).not.toThrow();
    }
  });
});
