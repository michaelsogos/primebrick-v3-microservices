/**
 * Blaise self-check — proves the brick's own wiring is real:
 * the route surface resolves, the DomainService constructs (I/O-free
 * ctor — getDal resolves lazily at first use), and the entity registry
 * carries the entities the db-meta patches create.
 *
 * No DB/NATS needed: these tests exercise construction-time contracts
 * only — the same guarantee `pnpm build` gives, plus spec shape.
 */
import { describe, it, expect } from "vitest";
import { DocumentTemplatesService } from "../modules/document-template/document-templates.service.js";
import { GenerationRequestsService } from "../modules/generation-request/generation-requests.service.js";
import { GenerationLogsService } from "../modules/generation-log/generation-logs.service.js";
import { ConfigEntriesService } from "../modules/config-entries/config-entries.service.js";
import { documentTemplateMeta } from "../modules/document-template/document-template.meta.js";
import { ENTITY_REGISTRY } from "../domain/entities/registry.js";

describe("blaise wiring", () => {
  it("entity registry carries config_entry + the three domain entities", () => {
    const names = ENTITY_REGISTRY.map((e) => e.name);
    expect(names).toContain("ConfigEntryEntity");
    expect(names).toContain("DocumentTemplateEntity");
    expect(names).toContain("GenerationRequestEntity");
    expect(names).toContain("GenerationLogEntity");
  });

  it("DomainService ctors are I/O-free (lazy dal)", () => {
    expect(() => new DocumentTemplatesService()).not.toThrow();
    expect(() => new GenerationRequestsService()).not.toThrow();
    expect(() => new GenerationLogsService()).not.toThrow();
    expect(() => new ConfigEntriesService()).not.toThrow();
  });

  it("document_template meta targets the entity and its namespace", () => {
    expect(documentTemplateMeta.entity).toBe("document_template");
    expect(documentTemplateMeta.entities_ns).toBe("blaise");
    expect(documentTemplateMeta.uid).toBe("uuid");
    const keys = documentTemplateMeta.columns.map((c) => c.key);
    expect(keys.slice(0, 5)).toEqual(["code", "language_iso", "name", "description", "enabled"]);
    expect(keys).toContain("version");
  });

  it("route handler carries a built OpenAPI spec (one declaration)", async () => {
    const { blaiseRouteHandler } = await import("../service-routes.js");
    const spec = blaiseRouteHandler.spec as {
      paths?: Record<string, unknown>;
      openapi?: string;
    };
    expect(spec.openapi).toBeDefined();
    const paths = Object.keys(spec.paths ?? {});
    expect(paths.some((p) => p.includes("/entities/document_template"))).toBe(true);
    expect(paths.some((p) => p.includes("/entities/generation_request"))).toBe(true);
    expect(paths.some((p) => p.includes("/entities/generation_log"))).toBe(true);
  });
});
