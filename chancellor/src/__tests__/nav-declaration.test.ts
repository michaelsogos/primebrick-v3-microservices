import { describe, expect, it } from "vitest";
import { validateNavDeclaration, isNavLeaf } from "@primebrick/sdk";

import { JOB_NAV } from "../nav-declaration.js";

/**
 * Write-time gate: the service's own nav declaration must pass the SAME
 * validator the BE applies at enrollment — a violation fails `pnpm test`
 * here long before registration rejects it.
 */
describe("JOB_NAV declaration", () => {
  it("passes the shared enrollment validator", () => {
    expect(validateNavDeclaration("chancellor", JOB_NAV, "system")).toBeNull();
  });

  it("declares the derived module access namespace", () => {
    expect(JOB_NAV.access).toBe("access.system.chancellor");
  });

  it("triggers is the module default leaf — GOTO(module) lands there", () => {
    const defaults = JOB_NAV.nav.filter(isNavLeaf).filter((l) => l.default === true);
    expect(defaults.map((l) => l.id)).toEqual(["triggers"]);
    // Paths are mechanical wiring (entityPaths × table name) — never an
    // aesthetic artifact. The AUTHORED UX lives in label/icon/order/default:
    // the user sees "Triggers" exactly as before, whichever slug the wire
    // carries. Asserting hand-prettified paths was a pre-entityPaths relic.
    expect(defaults[0].href).toBe("/system/chancellor/job_triggers");
    expect(defaults[0].label_key).toBe("chancellor.jobs.nav_triggers");
    expect(defaults[0].icon).toBe("list-checks");
  });

  it("schedules live at the plural leaf under the module prefix", () => {
    const routes = (JOB_NAV.routes ?? []).map((r) => r.route);
    expect(routes).toContain("/system/chancellor/job_schedules");
    // Manual schedule arming was absorbed into schedule-only triggers —
    // job_schedules is a read+disarm registry now, no create route.
    expect(routes).not.toContain("/system/chancellor/job_schedules/create");
    expect(routes).toContain("/system/chancellor/job_triggers");
    expect(routes).toContain("/system/chancellor/job_triggers/create");
    expect(routes).not.toContain("/system/chancellor");
    expect(routes).not.toContain("/system/chancellor/new");
  });

  it("every nav href resolves to a declared route", () => {
    const routes = new Set((JOB_NAV.routes ?? []).map((r) => r.route));
    for (const link of (JOB_NAV.nav ?? []).filter(isNavLeaf)) expect(routes.has(link.href)).toBe(true);
  });
});
