/**
 * Layer 2 integration spec — R2 template sections schema model.
 *
 * END-USER contract under test (ratified design 2026-12-10, user model SEC1):
 * the operator who edits templates in the designer works on content that IS
 * the template, with header/footer as shared reusable fragments — and broken
 * authoring can never enter the database because the write path rejects it.
 *
 * RED state expected pre-implementation: sections table does not exist,
 * validation seams do not exist — all migration/write-path probes fail.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { composeEmailDocument, renderEmail, validateMjmlFragment } from "../../src/modules/templates/render-pipeline.js";

const pool = new Pool({ connectionString: process.env.DATABASE_URL ?? "postgresql://primebrick:primebrick_dev@127.0.0.1:5432/primebrick" });

afterAll(async () => {
  await pool.end();
});

describe("R2 schema — migration facts on the live emailsender schema", () => {
  it("email_template_sections table exists", async () => {
    const r = await pool.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema='emailsender' AND table_name='email_template_sections'`,
    );
    expect(r.rows.length).toBe(1);
  });

  it("sections kind constraint rejects non-H/F kinds", async () => {
    const r = await pool.query(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid='emailsender.email_template_sections'::regclass AND contype='c'`,
    );
    expect(r.rows.map((x) => x.def).join(" ")).toMatch(/header/);
    expect(r.rows.map((x) => x.def).join(" ")).toMatch(/footer/);
  });

  it("shared std_header and std_footer sections are seeded in en-US and it-IT", async () => {
    const r = await pool.query(
      `SELECT code, language_iso, kind FROM emailsender.email_template_sections WHERE code IN ('std_header','std_footer') ORDER BY code, language_iso`,
    );
    const keys = r.rows.map((x) => `${x.code}/${x.language_iso}/${x.kind}`);
    expect(keys).toContain("std_header/en-US/header");
    expect(keys).toContain("std_footer/en-US/footer");
    expect(keys).toContain("std_header/it-IT/header");
    expect(keys).toContain("std_footer/it-IT/footer");
  });

  it("every real template carries content_mjml populated with valid refs", async () => {
    const r = await pool.query(
      `SELECT code, language_iso, content_mjml, header_section_code, footer_section_code
       FROM emailsender.email_templates WHERE code NOT LIKE 'e2e_gate_%' AND created_by != 'e2e-test'`,
    );
    expect(r.rows.length).toBeGreaterThan(0);
    for (const row of r.rows) {
      expect(row.content_mjml, `template ${row.code} missing content_mjml`).toBeTruthy();
      expect(row.header_section_code, `template ${row.code} missing header ref`).toBeTruthy();
      expect(row.footer_section_code, `template ${row.code} missing footer ref`).toBeTruthy();
    }
  });

  it("template refs resolve to same-language sections of the correct kind (or en-US fallback)", async () => {
    const r = await pool.query(
      `SELECT t.code, t.language_iso, t.header_section_code, t.footer_section_code
       FROM emailsender.email_templates t WHERE t.code NOT LIKE 'e2e_gate_%' AND t.created_by != 'e2e-test'`,
    );
    for (const row of r.rows) {
      for (const [refCol, kind] of [["header_section_code", "header"], ["footer_section_code", "footer"]] as const) {
        const s = await pool.query(
          `SELECT kind, language_iso FROM emailsender.email_template_sections WHERE code=$1 AND language_iso IN ($2, 'en-US') ORDER BY language_iso=$2 DESC LIMIT 1`,
          [row[refCol], row.language_iso],
        );
        expect(s.rows.length, `${row.code}: broken ref ${row[refCol]}`).toBe(1);
        expect(s.rows[0].kind, `${row.code}: ${row[refCol]} is not kind ${kind}`).toBe(kind);
      }
    }
  });

  it("expand-contract pin: body_html/body_text columns still exist pre-R3", async () => {
    const r = await pool.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema='emailsender' AND table_name='email_templates' AND column_name IN ('body_html','body_text')`,
    );
    expect(r.rows.length).toBe(2);
  });

  it("zombie mjml_source column is gone — the single source of truth is content_mjml", async () => {
    const r = await pool.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema='emailsender' AND table_name='email_templates' AND column_name='mjml_source'`,
    );
    expect(r.rows.length).toBe(0);
  });
});

describe("R2 end-user proof — real DB rows feed the render pipeline", () => {
  it("a real template + its sections render valid html+text through the R1 engine", async () => {
    const t = await pool.query(
      `SELECT * FROM emailsender.email_templates WHERE code NOT LIKE 'e2e_gate_%' AND created_by != 'e2e-test' AND content_mjml IS NOT NULL ORDER BY code LIMIT 1`,
    );
    expect(t.rows.length).toBe(1);
    const row = t.rows[0];
    const sections: Record<string, string> = {};
    for (const [refCol, key] of [["header_section_code", "header"], ["footer_section_code", "footer"]] as const) {
      const s = await pool.query(
        `SELECT mjml_source FROM emailsender.email_template_sections WHERE code=$1 AND language_iso IN ($2,'en-US') ORDER BY language_iso=$2 DESC LIMIT 1`,
        [row[refCol], row.language_iso],
      );
      sections[key] = s.rows[0].mjml_source;
    }
    const out = await renderEmail(
      { header: sections.header, content: row.content_mjml, footer: sections.footer },
      Object.fromEntries(Object.keys((row.variables as object) ?? {}).map((k) => [k, "probe"])),
    );
    expect(out.html).toContain("<table");
    expect(out.html).not.toContain("{{");
    expect(out.text.length).toBeGreaterThan(20);
  });
});

describe("R2 write-path enforcement — malformed authoring never enters the DB", () => {
  it("save-time validation seam exists and rejects semantically invalid mjml", async () => {
    // the write path must call validateMjmlFragment (R1) — probe the gate directly
    // through the same seam the service uses; implementation wires the seam into
    // the entity write hooks. RED state: fragments not yet gated anywhere.
    const errors = await validateMjmlFragment(`<mjsection><mj-column><mj-text>x</mj-text></mj-column></mjsection>`);
    expect(errors.length).toBeGreaterThan(0);
  });

  it("seeded sections and template contents all pass strict validation — the DB only holds valid authoring", async () => {
    const secs = await pool.query(`SELECT code, mjml_source FROM emailsender.email_template_sections`);
    expect(secs.rows.length).toBeGreaterThan(0);
    for (const s of secs.rows) {
      const errors = await validateMjmlFragment(s.mjml_source);
      expect(errors, `section ${s.code} invalid in DB`).toEqual([]);
    }
    const tpls = await pool.query(`SELECT code, content_mjml FROM emailsender.email_templates WHERE content_mjml IS NOT NULL`);
    for (const t of tpls.rows) {
      const errors = await validateMjmlFragment(t.content_mjml);
      expect(errors, `template ${t.code} content invalid in DB`).toEqual([]);
    }
  });
});
