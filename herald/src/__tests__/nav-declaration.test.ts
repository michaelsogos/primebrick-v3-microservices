import { describe, expect, it } from "vitest";
import { isNavLeaf, validateNavDeclaration } from "@primebrick/sdk";

import { HERALD_NAV } from "../nav-declaration.js";

/**
 * Write-time gate: the service's own nav declaration must pass the SAME
 * validator the BE applies at enrollment — a violation fails `pnpm test`
 * here long before registration rejects it.
 */
describe("HERALD_NAV declaration", () => {
  it("passes the shared enrollment validator", () => {
    expect(validateNavDeclaration("herald", HERALD_NAV, "system")).toBeNull();
  });

  it("declares the derived module access namespace", () => {
    expect(HERALD_NAV.access).toBe("access.system.herald");
  });

  it("providers is the module default leaf — GOTO(module) lands there", () => {
    const defaults = HERALD_NAV.nav.filter(isNavLeaf).filter((l) => l.default === true);
    expect(defaults.map((l) => l.id)).toEqual(["providers"]);
    expect(defaults[0].href).toBe("/system/herald/providers");
  });

  it("declares the list/create/detail triplets under the module prefix", () => {
    const routes = (HERALD_NAV.routes ?? []).map((r) => r.route);
    for (const leaf of ["providers", "templates"]) {
      expect(routes).toContain(`/system/herald/${leaf}`);
      expect(routes).toContain(`/system/herald/${leaf}/create`);
      expect(routes).toContain(`/system/herald/${leaf}/[uuid]`);
    }
    expect(routes).not.toContain("/system/herald");
    expect(routes).not.toContain("/system/herald/new");
  });

  it("remote routes point at the module-assets chunk", () => {
    const remote = (HERALD_NAV.routes ?? []).filter((r) => r.component_url);
    expect(remote.map((r) => r.kind)).toEqual(["create", "detail", "create", "detail"]);
    for (const r of remote) {
      expect(r.component_url).toBe("/svc/herald/api/v1/module-assets/herald-pages.js");
      expect(r.component_format).toBe("esm-mount");
    }
  });

  it("every nav href resolves to a declared route", () => {
    const routes = new Set((HERALD_NAV.routes ?? []).map((r) => r.route));
    for (const link of HERALD_NAV.nav.filter(isNavLeaf)) expect(routes.has(link.href)).toBe(true);
  });
});
