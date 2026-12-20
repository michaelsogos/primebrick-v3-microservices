/**
 * check-exists — the derived unique-probe route, BE edition.
 *
 * Contract mirror of the US SDK router (ai-plans/remote-check-autowire.md):
 *  - `GET /api/v1/entities/<entity>/check-exists` registers IFF the service
 *    exposes `checkExists` AND the served meta carries `uniques` groups —
 *    derivation, never declaration; gated on the `list` permission.
 *  - Query is the standard `filters[i][field]/[op]/[value]` QS bracket
 *    serialization (qs-extended already parses it structured).
 *  - The equality field set must EXACTLY match one unique group; the only
 *    extra filter allowed is `<uid> != <uuid>` — violations are 400.
 *  - Response: `{ available }` — never a count, never a row.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import type { IRouter } from "express";

vi.mock("../../modules/auth/rbac.middleware.js", () => ({
  PERMISSION_DECLARED: Symbol.for("primebrick.permission_declared"),
  rbacHandler: (perms: unknown[]) => {
    const declared = Array.isArray(perms) ? (perms as string[]) : [];
    const h: any = (req: any, _res: any, next: any) => {
      req.user = { id: "user-1", permissions: new Set(["*"]), isAdmin: true };
      next();
    };
    h[Symbol.for("primebrick.permission_declared")] = { declared };
    return h;
  },
}));

vi.mock("../../modules/auth/mfa-step-up.middleware.js", () => ({
  requireMfaStepUp: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../meta-assembler.js", () => ({ assembleMeta: () => ({ meta: true }) }));

vi.mock("../entity-write.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../entity-write.js")>();
  return {
    ...orig,
    runEntityWrite: async (_t: unknown, fn: (tx: unknown) => Promise<unknown>, afterWrite?: () => void | Promise<void>) => {
      const result = await fn({});
      await afterWrite?.();
      return result;
    },
  };
});

import { makeEntityRouter } from "../entity-router.js";
import { mountRouter, type TestApp } from "../../controllers/http/__tests__/harness.js";
import { Permission, extJsonParse } from "@primebrick/sdk";
import { Entity, EntityBase, Auditable, Deletable } from "@primebrick/dal-pg";

type MetaColumn = { key: string; uniques?: string[]; hidden?: boolean };

@Entity("test_ce_entities")
class CheckExistsTestEntity extends Deletable(Auditable(EntityBase)) {}

const UUID = "123e4567-e89b-42d3-a456-426614174000";

function ceMeta(columns: Partial<MetaColumn>[]): never {
  return {
    entity: "test_ce_entity",
    translation_key: "test_ce_entity",
    uid: "uuid",
    display_field: "name",
    columns: columns.map((c, i) => ({
      key: c.key!,
      label_key: `app.${c.key}`,
      type: "text",
      order: (i + 1) * 10,
      ...c,
    })),
  } as never;
}

function makeService(withCheckExists = true) {
  const svc: Record<string, unknown> = {
    list: vi.fn().mockResolvedValue({ rows: [] }),
    get: vi.fn().mockResolvedValue({ uuid: UUID, version: 1 }),
  };
  if (withCheckExists) svc.checkExists = vi.fn().mockResolvedValue(false);
  return svc as { checkExists?: ReturnType<typeof vi.fn> } & Record<string, unknown>;
}

function buildRouter(service: Record<string, unknown>, meta: never): IRouter {
  return makeEntityRouter({
    entityName: "test_ce_entity",
    entity: CheckExistsTestEntity,
    meta,
    service,
    permissions: {
      list: [Permission.ROLE_MAPPING_READ_ALL],
    },
    schemas: {},
  } as never);
}

const BASE = "/api/v1/entities/test_ce_entity";

function qs(filters: Array<{ field: string; op: string; value: string }>): string {
  return filters
    .map(
      (f, i) =>
        `filters[${i}][field]=${encodeURIComponent(f.field)}&filters[${i}][op]=${encodeURIComponent(f.op)}&filters[${i}][value]=${encodeURIComponent(f.value)}`,
    )
    .join("&");
}

describe("makeEntityRouter — check-exists derivation", () => {
  const uniqueMeta = ceMeta([{ key: "name", uniques: ["solo:name"] as never }, { key: "uuid" }]);

  describe("registered (service implements checkExists + meta carries uniques)", () => {
    const service = makeService(true);
    let app: TestApp;
    beforeAll(async () => {
      app = await mountRouter(buildRouter(service, uniqueMeta));
    });
    afterAll(() => app.close());

    it("exact-match solo group → 200 { available: true } when the probe finds nothing", async () => {
      const res = await fetch(`${app.baseUrl}${BASE}/check-exists?${qs([{ field: "name", op: "=", value: "abc" }])}`);
      expect(res.status).toBe(200);
      const body = extJsonParse<any>(await res.text());
      expect(body).toEqual({ available: true });
      expect(service.checkExists).toHaveBeenCalledWith([{ field: "name", op: "=", value: "abc" }]);
    });

    it("probe hit → { available: false }", async () => {
      (service.checkExists as ReturnType<typeof vi.fn>).mockResolvedValueOnce(true);
      const res = await fetch(`${app.baseUrl}${BASE}/check-exists?${qs([{ field: "name", op: "=", value: "taken" }])}`);
      expect(res.status).toBe(200);
      const body = extJsonParse<any>(await res.text());
      expect(body).toEqual({ available: false });
    });

    it("uid `!=` self-exclusion is accepted and forwarded", async () => {
      const res = await fetch(
        `${app.baseUrl}${BASE}/check-exists?${qs([
          { field: "name", op: "=", value: "abc" },
          { field: "uuid", op: "!=", value: UUID },
        ])}`,
      );
      expect(res.status).toBe(200);
      expect(service.checkExists).toHaveBeenCalledWith([
        { field: "name", op: "=", value: "abc" },
        { field: "uuid", op: "!=", value: UUID },
      ]);
    });

    it("missing group member → 400", async () => {
      const res = await fetch(`${app.baseUrl}${BASE}/check-exists?${qs([{ field: "uuid", op: "!=", value: UUID }])}`);
      expect(res.status).toBe(400);
    });

    it("extra non-uid field → 400", async () => {
      const res = await fetch(
        `${app.baseUrl}${BASE}/check-exists?${qs([
          { field: "name", op: "=", value: "abc" },
          { field: "note", op: "=", value: "x" },
        ])}`,
      );
      expect(res.status).toBe(400);
    });

    it("non-equality op on a member → 400", async () => {
      const res = await fetch(`${app.baseUrl}${BASE}/check-exists?${qs([{ field: "name", op: "ILIKE", value: "%a%" }])}`);
      expect(res.status).toBe(400);
    });

    it("no filters at all → 400", async () => {
      const res = await fetch(`${app.baseUrl}${BASE}/check-exists`);
      expect(res.status).toBe(400);
    });

    it("composite group requires the full participant set", async () => {
      const compositeMeta = ceMeta([
        { key: "org", uniques: ["pair"] as never },
        { key: "slug", uniques: ["pair"] as never },
      ]);
      const svc = makeService(true);
      const app2 = await mountRouter(buildRouter(svc, compositeMeta));
      try {
        const partial = await fetch(`${app2.baseUrl}${BASE}/check-exists?${qs([{ field: "org", op: "=", value: "a" }])}`);
        expect(partial.status).toBe(400);
        const full = await fetch(
          `${app2.baseUrl}${BASE}/check-exists?${qs([
            { field: "org", op: "=", value: "a" },
            { field: "slug", op: "=", value: "b" },
          ])}`,
        );
        expect(full.status).toBe(200);
      } finally {
        await app2.close();
      }
    });
  });

  it("does NOT register when the service lacks checkExists — the segment falls through to 404/405", async () => {
    const service = makeService(false);
    const app = await mountRouter(buildRouter(service, uniqueMeta));
    try {
      const res = await fetch(`${app.baseUrl}${BASE}/check-exists?${qs([{ field: "name", op: "=", value: "abc" }])}`);
      // no literal route, no :uuid sibling registered (only `list` permission) → 404
      expect(res.status).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("does NOT register when meta has no uniques", async () => {
    const service = makeService(true);
    const app = await mountRouter(buildRouter(service, ceMeta([{ key: "name" }])));
    try {
      const res = await fetch(`${app.baseUrl}${BASE}/check-exists?${qs([{ field: "name", op: "=", value: "abc" }])}`);
      expect(res.status).toBe(404);
    } finally {
      await app.close();
    }
  });
});
