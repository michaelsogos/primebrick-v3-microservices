/**
 * RED spec — latent wire trap in the legacy entity-router's BulkItemsSchema.
 *
 * `extJsonBodyParser` hydrates every JSON integer as native bigint. The bulk
 * item schema declared `version: z.number().int()` — any bulk-delete/restore
 * request with an integer version is rejected 400 on the wire. No legacy
 * entity registers bulk permissions today (verified 2026-12-24: zero bulk
 * permissions across the 8 auth-admin routers in lancelot+be-v3), so the trap
 * is unreachable in production — this spec mounts the router the way a future
 * bulk-enabled consumer would and measures the real HTTP behavior.
 *
 * GREEN after fix: zBoundedInt accepts bigint|number and normalizes to the
 * domain bigint — the stub service receives BigInt versions.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { extJsonStringify } from "@primebrick/sdk";

const mocks = vi.hoisted(() => ({
  PERMISSION_DECLARED_TEST: Symbol.for("primebrick.permission_declared"),
  service: {
    bulkDelete: vi.fn().mockResolvedValue([]),
    bulkRestore: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock("../../../modules/auth/rbac.middleware.js", () => ({
  PERMISSION_DECLARED: mocks.PERMISSION_DECLARED_TEST,
  rbacHandler: () => {
    const h: any = (req: any, _res: any, next: any) => {
      req.user = { id: "user-1", permissions: new Set(["*"]), isAdmin: true };
      req.rawAccessToken = "tok-1";
      next();
    };
    h[mocks.PERMISSION_DECLARED_TEST] = { declared: ["test.perm"] };
    return h;
  },
}));

import { makeEntityRouter } from "../../../http/entity-router.js";
import { OrganizationEntity } from "../../../modules/auth/organization_entity.js";
import { organizationMeta } from "../../../modules/auth/organizations.meta.js";
import { Permission } from "@primebrick/sdk";
import { mountRouter, type TestApp } from "./harness.js";

let app: TestApp;
beforeAll(async () => {
  app = await mountRouter(
    makeEntityRouter({
      entityName: "organization",
      entity: OrganizationEntity,
      meta: organizationMeta,
      service: mocks.service as any,
      permissions: {
        bulkDelete: [Permission.ORGANIZATION_DELETE_SINGLE],
        bulkRestore: [Permission.ORGANIZATION_RESTORE_SINGLE],
      },
      schemas: {},
    }),
  );
});
afterAll(() => app.close());

const UUID = "123e4567-e89b-42d3-a456-426614174000";

function bulkBody(version: number) {
  // What the FE actually serializes: a plain JSON integer version.
  return extJsonStringify({ items: [{ uuid: UUID, version }] });
}

describe("legacy entity-router bulk ops — ext-json wire trap", () => {
  it("bulk-delete accepts an integer version (hydrated bigint) — no 400", async () => {
    const res = await fetch(`${app.baseUrl}/api/v1/entities/organization/bulk-delete`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: bulkBody(3),
    });
    expect(res.status).toBe(200);
    expect(mocks.service.bulkDelete).toHaveBeenCalled();
    const items = mocks.service.bulkDelete.mock.calls.at(-1)?.[0];
    expect(typeof items[0].version).toBe("bigint");
    expect(items[0].version).toBe(3n);
  });

  it("bulk-restore accepts an integer version (hydrated bigint) — no 400", async () => {
    const res = await fetch(`${app.baseUrl}/api/v1/entities/organization/bulk-restore`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: bulkBody(7),
    });
    expect(res.status).toBe(200);
    const items = mocks.service.bulkRestore.mock.calls.at(-1)?.[0];
    expect(items[0].version).toBe(7n);
  });
});
