import { describe, expect, it } from "vitest";
import { flattenNavLeaves, validateNavDeclaration } from "@primebrick/sdk";

import { AI_NAV } from "../nav-declaration.js";

/**
 * Write-time gate: the service's own nav declaration must pass the SAME
 * validator the BE applies at enrollment — a violation fails `pnpm test`
 * here long before registration rejects it.
 */
describe("AI_NAV declaration", () => {
  it("passes the shared enrollment validator", () => {
    expect(validateNavDeclaration("nimue", AI_NAV, "system")).toBeNull();
  });

  it("declares the four ai-domain remote sheets under the nimue.* keyspace", () => {
    const keys = (AI_NAV.sheets ?? []).map((s) => s.key).sort();
    expect(keys).toEqual([
      "nimue.cerebellum",
      "nimue.modelCache",
      "nimue.modelImport",
      "nimue.modelTestReport",
    ]);
  });

  it("every sheet points at the ai-sheets esm-mount chunk", () => {
    for (const sheet of AI_NAV.sheets ?? []) {
      expect(sheet.component_url).toBe("/svc/nimue/api/v1/module-assets/ai-sheets.js");
      expect(sheet.component_format).toBe("esm-mount");
    }
  });

  it("declares the three remote pages under /system/nimue on the ai-pages chunk — the bare prefix is never a page", () => {
    const routes = (AI_NAV.routes ?? []).map((r) => r.route).sort();
    expect(routes).toEqual(["/system/nimue/assistant", "/system/nimue/console", "/system/nimue/docs-index"]);
    expect(routes).not.toContain("/system/nimue");
    for (const route of AI_NAV.routes ?? []) {
      expect(route.kind).toBe("page");
      expect(route.component_url).toBe("/svc/nimue/api/v1/module-assets/ai-pages.js");
      expect(route.component_format).toBe("esm-mount");
    }
  });

  it("the assistant route carries NO label_key — the page title derives from the nav leaf by href (L1.NAMING: one name, impossible to drift)", () => {
    const assistant = (AI_NAV.routes ?? []).find((r) => r.route === "/system/nimue/assistant");
    expect(assistant).toBeDefined();
    expect(assistant!.label_key, "the assistant route must not override the nav-derived title").toBeUndefined();
    const leaf = flattenNavLeaves(AI_NAV.nav).find((l) => l.href === "/system/nimue/assistant");
    expect(leaf, "the derivation source must exist — a nav leaf at the same href").toBeDefined();
    expect(leaf!.label_key).toBe("nimue.nav.assistant");
    // The other remote pages still carry their pre-existing overrides —
    // ledgered drift, outside the L1.NAMING scope (user decides whether to extend).
    for (const route of (AI_NAV.routes ?? []).filter((r) => r.route !== "/system/nimue/assistant")) {
      expect(route.label_key).toMatch(/^nimue\./);
    }
  });

  it("nav links resolve to declared routes and live under nimue.* labels", () => {
    const hrefs = (AI_NAV.routes ?? []).map((r) => r.route);
    for (const link of flattenNavLeaves(AI_NAV.nav)) {
      expect(hrefs).toContain(link.href);
      expect(link.label_key).toMatch(/^nimue\./);
    }
  });

  it("module-level access is the derived access.system.nimue namespace", () => {
    expect(AI_NAV.access).toBe("access.system.nimue");
  });

  it("the console leaf is the module default — GOTO(module) lands there", () => {
    const defaults = flattenNavLeaves(AI_NAV.nav).filter((l) => l.default === true);
    expect(defaults.map((l) => l.id)).toEqual(["console"]);
    expect(defaults[0].href).toBe("/system/nimue/console");
  });
});
