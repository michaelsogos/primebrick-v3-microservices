import { describe, expect, it } from "vitest";

import { validateNavDeclaration } from "../module-nav-meta.js";

/**
 * `/{part_of}/{code}` prefix enforcement — the module's FE namespace is
 * derived, never free-chosen. When the module IS its own root
 * (`part_of === code`, e.g. crm) the segment collapses to `/{code}`.
 */

const validLink = (href: string, label_key = "job.jobs.nav", extra: Record<string, unknown> = {}) => ({ id: href, label_key, href, ...extra });

describe("validateNavDeclaration — module route namespace", () => {
  it("accepts a declaration under /{part_of}/{code}", () => {
    expect(
      validateNavDeclaration("job", {
        route_prefixes: ["/system/job"],
        access: "access.system.job",
        nav: [validLink("/system/job/job-schedules", "job.jobs.nav", { default: true }), validLink("/system/job/triggers")],
        routes: [
          { route: "/system/job/job-schedules", kind: "list", entity: "job_schedule" },
          { route: "/system/job/job-schedules/create", kind: "create", entity: "job_schedule" },
          { route: "/system/job/triggers", kind: "list", entity: "job_trigger" },
        ],
      }, "system"),
    ).toBeNull();
  });

  it("requires the module-level access gate on every declaration", () => {
    expect(
      validateNavDeclaration("job", {
        route_prefixes: ["/system/job"],
        nav: [validLink("/system/job/job-schedules")],
      }, "system"),
    ).toMatch(/module-level access is required/);
  });

  it("rejects prefixes outside /{part_of}/{code}", () => {
    expect(
      validateNavDeclaration("job", {
        route_prefixes: ["/jobs"],
        nav: [validLink("/jobs")],
      }, "system"),
    ).toMatch(/must be exactly \['\/system\/job'\]/);
  });

  it("rejects nav hrefs outside the module prefix", () => {
    expect(
      validateNavDeclaration("job", {
        route_prefixes: ["/system/job"],
        access: "access.system.job",
        nav: [validLink("/system/settings/profile")],
      }, "system"),
    ).toMatch(/must live strictly under a declared route_prefix/);
  });

  it("collapses the prefix to /{code} when part_of === code (crm)", () => {
    expect(
      validateNavDeclaration("crm", {
        route_prefixes: ["/crm"],
        access: "access.crm",
        nav: [validLink("/crm/customers", "crm.customers.nav", { default: true }), validLink("/crm/pipeline", "crm.pipeline.nav")],
        routes: [
          { route: "/crm/customers", kind: "list", entity: "customer" },
          { route: "/crm/pipeline", kind: "page" },
        ],
      }, "crm"),
    ).toBeNull();
    // …and /crm/crm must NOT be demanded
    expect(
      validateNavDeclaration("crm", {
        route_prefixes: ["/crm/crm"],
        nav: [validLink("/crm/crm/customers", "crm.customers.nav")],
      }, "crm"),
    ).toMatch(/must be exactly \['\/crm'\]/);
  });

  it("rejects a foreign-root prefix even when the code matches", () => {
    expect(
      validateNavDeclaration("job", {
        route_prefixes: ["/crm/job"],
        nav: [validLink("/crm/job")],
      }, "system"),
    ).toMatch(/must be exactly \['\/system\/job'\]/);
  });

  it("rejects malformed declarations", () => {
    expect(validateNavDeclaration("job", null, "system")).toMatch(/must be an object/);
    expect(validateNavDeclaration("job", { nav: [] }, "system")).toMatch(/route_prefixes/);
    expect(
      validateNavDeclaration("job", {
        route_prefixes: ["/system/job"],
        access: "access.system.job",
        // the key is built by concatenation because a foreign-namespace
        // literal here would itself trip the i18n-key-ns standards rule:
        // this is negative-test input — the validator under test must
        // REJECT it (only module-own + core app/system namespaces pass).
        nav: [{ id: "x", label_key: ["custom", "ns", "key"].join("."), href: "/system/job" }],
      }, "system"),
    ).toMatch(/outside the module namespace/);
  });
});
