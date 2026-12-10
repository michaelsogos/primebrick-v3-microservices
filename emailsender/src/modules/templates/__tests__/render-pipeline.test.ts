/**
 * Layer 1 unit test — email render pipeline (pure engine, zero I/O).
 *
 * Contract under test (user-ratified design 2026-12-10, probe-proven):
 * - sections (header/content/footer mjml fragments) are concatenated into
 *   ONE `<mjml><mj-body>` document, in order — composition is manual concat,
 *   mj-include is NEVER used (CVE-2025-67898, permanently disabled no-op);
 * - handlebars interpolation runs BEFORE mjml compilation — proven order:
 *   mjml-first destroys `{{#if}}` conditionals; handlebars-first preserves
 *   variables, escaping, conditionals and partials;
 * - escaping is ON by default — user-supplied variables can never inject
 *   markup into the html output;
 * - mjml2html runs with validationLevel strict — malformed fragments are
 *   rejected with precise errors, never silently rendered;
 * - output carries both the html body and an auto-generated text version.
 */
import { describe, it, expect } from "vitest";
import { composeEmailDocument, renderEmail, validateMjmlFragment } from "../render-pipeline.js";

const HEADER = `<mj-section><mj-column><mj-text>BRAND-HEADER</mj-text></mj-column></mj-section>`;
const CONTENT = `<mj-section><mj-column><mj-text>Hello {{display_name}}</mj-text></mj-column></mj-section>`;
const FOOTER = `<mj-section><mj-column><mj-text>FOOTER-DISCLAIMER</mj-text></mj-column></mj-section>`;

describe("composeEmailDocument", () => {
  it("concatenates header + content + footer in order inside a single mjml/mj-body wrapper", () => {
    const doc = composeEmailDocument({ header: HEADER, content: CONTENT, footer: FOOTER });
    expect(doc).toContain("<mjml>");
    expect(doc).toContain("<mj-body>");
    const headIdx = doc.indexOf("BRAND-HEADER");
    const contentIdx = doc.indexOf("Hello");
    const footIdx = doc.indexOf("FOOTER-DISCLAIMER");
    expect(headIdx).toBeGreaterThanOrEqual(0);
    expect(headIdx).toBeLessThan(contentIdx);
    expect(contentIdx).toBeLessThan(footIdx);
  });

  it("composes with content only when header/footer are absent", () => {
    const doc = composeEmailDocument({ content: CONTENT });
    expect(doc).toContain("Hello {{display_name}}");
    expect(doc).not.toContain("BRAND-HEADER");
  });
});

describe("renderEmail — happy path", () => {
  it("interpolates variables into the final html", async () => {
    const out = await renderEmail({ content: CONTENT }, { display_name: "Mario" });
    expect(out.html).toContain("Hello Mario");
    expect(out.html).not.toContain("{{display_name}}");
  });

  it("compiles mjml — output is client-grade table markup, never raw mjml tags", async () => {
    const out = await renderEmail({ content: CONTENT }, { display_name: "Mario" });
    expect(out.html).toContain("<table");
    expect(out.html).not.toContain("<mj-section");
    expect(out.html).not.toContain("<mj-text");
  });

  it("escapes html in variables by default — injection cannot produce markup", async () => {
    const out = await renderEmail({ content: CONTENT }, { display_name: "Mario <b>bold</b>" });
    expect(out.html).toContain("&lt;b&gt;");
    expect(out.html).not.toContain("<b>bold</b>");
  });

  it("supports handlebars conditionals — the proof-driven reason handlebars runs first", async () => {
    const conditional = `<mj-section><mj-column><mj-text>{{#if show_extra}}EXTRA-BLOCK{{/if}}base</mj-text></mj-column></mj-section>`;
    const withExtra = await renderEmail({ content: conditional }, { show_extra: true });
    expect(withExtra.html).toContain("EXTRA-BLOCK");
    const without = await renderEmail({ content: conditional }, { show_extra: false });
    expect(without.html).not.toContain("EXTRA-BLOCK");
    expect(without.html).toContain("base");
  });

  it("supports handlebars partials passed at render time", async () => {
    const withPartial = `<mj-section><mj-column><mj-text>{{> signature}}</mj-text></mj-column></mj-section>`;
    const out = await renderEmail(
      { content: withPartial },
      {},
      { partials: { signature: "The PrimeBrick team" } },
    );
    expect(out.html).toContain("The PrimeBrick team");
  });

  it("generates the text version automatically — no tags, content readable", async () => {
    const out = await renderEmail({ header: HEADER, content: CONTENT, footer: FOOTER }, { display_name: "Mario" });
    expect(out.text).toContain("Hello Mario");
    expect(out.text).toContain("FOOTER-DISCLAIMER");
    expect(out.text).not.toContain("<table");
    expect(out.text).not.toContain("<td");
  });
});

describe("renderEmail — strict validation gate", () => {
  it("REJECTS unknown elements with a precise validation error — never silent rendering", async () => {
    const broken = `<mjsection><mj-column><mj-text>x</mj-text></mj-column></mjsection>`;
    await expect(renderEmail({ content: broken }, {})).rejects.toThrow(/doesn't exist|line/i);
  });

  it("REJECTS structurally invalid nesting — mj-column cannot live directly inside mj-body", async () => {
    const badNesting = `<mj-column><mj-text>x</mj-text></mj-column>`;
    await expect(renderEmail({ content: badNesting }, {})).rejects.toThrow(/cannot be used inside|line/i);
  });

  it("DOCUMENTED HAZARD pending D-WF1: unclosed tags are invisible to validation AND silently drop content", async () => {
    // empirical probe 2026-12-10: htmlparser never reports unclosed tags (strict AND soft
    // both zero errors) AND the unclosed element's text content is silently LOST in output.
    // strict validation gates SEMANTIC malformation only (unknown elements, bad nesting).
    // closing this hole requires an XML well-formedness pre-check with false-positive
    // tradeoffs (void elements like <mj-divider> without self-close slash) — user decision
    // D-WF1 in the governing plan. until then the spec pins the truth, never a lie.
    const unclosed = `<mj-section><mj-column><mj-text>vanishing content`;
    const out = await renderEmail({ content: unclosed }, {});
    expect(out.html).not.toContain("vanishing content");
  });

  it("REJECTS mj-include usage — includes are a permanently disabled no-op feature", async () => {
    const withInclude = `<mj-section><mj-column><mj-text>x</mj-text></mj-column></mj-section>`;
    const doc = `<mjml><mj-head><mj-include path="./evil.mjml" /></mj-head><mj-body>${withInclude}</mj-body></mjml>`;
    await expect(renderEmail({ content: withInclude }, {}, { precomposedDocument: doc })).rejects.toThrow();
  });
});

describe("validateMjmlFragment — save-time gate shape", () => {
  it("returns empty errors for a valid fragment", async () => {
    const errors = await validateMjmlFragment(CONTENT);
    expect(errors).toEqual([]);
  });

  it("returns precise errors for a malformed fragment", async () => {
    const errors = await validateMjmlFragment(`<mjsection><mj-column><mj-text>x</mj-text></mj-column></mjsection>`);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.join(" ")).toMatch(/doesn.t exist|line/i);
  });
});
