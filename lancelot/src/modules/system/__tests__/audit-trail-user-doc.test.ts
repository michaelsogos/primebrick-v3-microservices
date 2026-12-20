/**
 * Task 11 — the USER doc contract: compliance truths in user language.
 *
 * docs/user-guide is ingested into the end-user AI knowledge base — the
 * guide agent will QUOTE this page to end users. The page must exist and
 * state the verified facts of the platform:
 *
 *   1. names survive account deletion (frozen attribution — transparency)
 *   2. audit entries are kept 12 months then automatically deleted
 *   3. what the user actually sees (who created/modified what, when)
 *
 * …in user language: benefit first, no implementation jargon (tone rule).
 *
 * RED: docs/user-guide has no audit page at all.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const docPath = join(here, "..", "..", "..", "..", "docs", "user-guide", "audit-trail.mdx");

describe("user-guide audit-trail.mdx — the end-user compliance page", () => {
  it("exists — the KB must ingest it", () => {
    expect(existsSync(docPath), "docs/user-guide/audit-trail.mdx missing").toBe(true);
  });

  it("states that names survive account deletion, in user language", () => {
    const doc = readFileSync(docPath, "utf8");
    expect(
      /delet|remov|leav|eras/i.test(doc) && /name/i.test(doc),
      "the page must tell users that a colleague's name stays on their work after account deletion",
    ).toBe(true);
  });

  it("states the 12-month retention and automatic deletion", () => {
    const doc = readFileSync(docPath, "utf8");
    expect(doc, "the page must state the 12-month retention").toMatch(/12[\s-]?month/i);
  });

  it("never leaks implementation jargon (tone rule)", () => {
    const doc = readFileSync(docPath, "utf8");
    for (const jargon of ["pg_partman", "changed_by_name", "partition", "JSONB", "fire-and-forget"]) {
      expect(doc, `jargon leak: ${jargon}`).not.toContain(jargon);
    }
  });
});
