import { describe, expect, it } from "vitest";
import { deriveEntityNav, validateNavDeclaration } from "@primebrick/sdk";

import { AI_NAV } from "../nav-declaration.js";
import { aiEntityDecls } from "../controllers/http/entities-route.js";

/**
 * Enrollment-truth gate — validates what the BE validates.
 *
 * The pre-existing gate validates the HAND-WRITTEN nav, but enrollment
 * validates the DERIVED one: createMicroservice runs deriveEntityNav over
 * the entity decls before registration, and derived list leaves come from
 * the table name verbatim. A singular table name (ai_cerebellum) passes the
 * raw-nav gate yet is rejected by the BE at enrollment — the brick loops
 * forever and never registers.
 *
 * This test replicates the exact enrollment chain: derive, then validate.
 * RED today: the derived leaf /system/nimue/ai_cerebellum is singular.
 */
describe("AI_NAV as the BE sees it — derived, then validated", () => {
  it("the derived enrollment nav passes the same validator the BE applies", () => {
    const derived = deriveEntityNav(aiEntityDecls, AI_NAV, { module_code: "nimue" });
    expect(validateNavDeclaration("nimue", derived, "system")).toBeNull();
  });
});
