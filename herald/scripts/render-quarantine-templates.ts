/**
 * render-quarantine-templates — the anti-spam template verification seam
 * (S4 wiring, D4 ratified 2026-12-18): the quarantine canon (2 codes × 7
 * languages) is proven by RENDERING through herald's own pipeline — the
 * exact compose → handlebars-first → mjml-strict chain the dispatch rides —
 * with zero sends. The spec harness (workspace storage-quarantine-notify)
 * consumes the trailing JSON line:
 *
 *   { rendered, failures, variables_covered }
 *
 * Sample variables double as the richness proof: if the html carries the
 * logical filename, the variable resolved — the same substitution the real
 * chain performs with event-payload values.
 */
import "dotenv/config";
import { Pool } from "pg";
import { assertDbEnv } from "@primebrick/sdk";
import { renderEmail } from "../src/modules/templates/render-pipeline.js";
import { resolveComposition, type CompositionStore, type TemplateRow } from "../src/modules/templates/template-composition.js";

const CODES = ["storage_file_quarantined", "storage_scan_error"];
const LANGS = ["de-DE", "en-GB", "en-US", "es-ES", "fr-FR", "it-IT", "pt-PT"];

const SAMPLE: Record<string, unknown> = {
  object_key: "fattura-marzo.pdf",
  namespace_code: "documenti-clienti",
  sha256: "d2ad80ba7e9a07a6cd15a36e2a3f9b7c8e1d2f3a4b5c6d7e8f9a0b1c2d3e4f5a",
  size_bytes: 182044,
  reason: "clamav detection: Eicar-Test-Signature",
  engine: "clamav-1.4.3",
  support_email: "supporto@example.com",
};

async function main() {
  const { url } = await assertDbEnv();
  const pool = new Pool({ connectionString: url, max: 2 });
  const failures: Array<{ code: string; language: string; error: string }> = [];
  let rendered = 0;
  const covered = new Set<string>();
  try {
    // the store mirrors the email-service composition store verbatim —
    // rows straight from the governed tables, sections with en-US fallback.
    const store: CompositionStore = {
      template: async (code, language) => {
        const r = await pool.query(
          `SELECT uuid, code, language_iso, subject, content_mjml, header_section_code, footer_section_code, text_override
           FROM herald.email_templates WHERE code=$1 AND language_iso=$2 AND deleted_at IS NULL LIMIT 1`,
          [code, language],
        );
        return (r.rows[0] as TemplateRow) ?? null;
      },
      section: async (code, kind, language) => {
        for (const lang of [language, "en-US"]) {
          const r = await pool.query(
            `SELECT mjml_source FROM herald.email_template_sections WHERE code=$1 AND kind=$2 AND language_iso=$3 AND deleted_at IS NULL LIMIT 1`,
            [code, kind, lang],
          );
          if (r.rows[0]?.mjml_source) return r.rows[0].mjml_source as string;
        }
        return null;
      },
      configValue: async (key) => {
        const r = await pool.query(`SELECT value FROM herald.config_entries WHERE key=$1 AND deleted_at IS NULL LIMIT 1`, [key]);
        return r.rows[0]?.value ?? undefined;
      },
    };

    for (const code of CODES) {
      for (const lang of LANGS) {
        try {
          const row = await store.template(code, lang);
          if (!row) throw new Error("template row missing");
          const sections = await resolveComposition(store, row);
          const { html } = await renderEmail(sections, SAMPLE);
          const dumpIdx = process.argv.indexOf("--dump");
          if (dumpIdx !== -1 && process.argv[dumpIdx + 1]) {
            const { writeFileSync, mkdirSync } = await import("node:fs");
            const { join } = await import("node:path");
            mkdirSync(process.argv[dumpIdx + 1], { recursive: true });
            writeFileSync(join(process.argv[dumpIdx + 1], `${code}.${lang}.html`), html);
          }
          for (const [k, v] of Object.entries(SAMPLE)) {
            if (typeof v === "string" && html.includes(v)) covered.add(k);
            if (k === "size_bytes" && html.includes(String(v))) covered.add(k);
          }
          rendered += 1;
        } catch (err) {
          failures.push({ code, language: lang, error: err instanceof Error ? err.message : String(err) });
        }
      }
    }
  } finally {
    await pool.end();
  }
  // the trailing JSON line is the harness contract — keep it last, keep it single-line.
  console.log(JSON.stringify({ rendered, failures, variables_covered: [...covered].sort() }));
  if (failures.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
