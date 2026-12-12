/**
 * TURN R3 — composition resolution + send-path wiring contract.
 * RED-first: written before template-composition.ts exists.
 *
 * Contract:
 *  1. resolveComposition lazy-resolves header/footer refs in the template
 *     language, producing validatable mjml fragments from the live DB.
 *  2. Language fallback chain (ratified L2=B): user lang → org-default
 *     config (`default_language_iso` when seeded) → en-US hardcoded last.
 *  3. A fully-composed render from real DB rows interpolates every variable
 *     and carries the shared branded fragments (logo, footer disclaimer).
 *  4. text_override wins over the auto-generated text version.
 */
import "dotenv/config";
import { describe, it, expect, afterAll } from "vitest";
import { Pool } from "pg";
import {
  resolveComposition,
  resolveTemplateWithFallback,
  type CompositionStore,
  type TemplateRow,
} from "../../src/modules/templates/template-composition.js";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

/** Test-local pg adapter for the dependency-injected composition contract. */
function pgCompositionStore(p: Pool): CompositionStore {
  return {
    async template(code, language) {
      const r = await p.query(
        `SELECT * FROM emailsender.email_templates WHERE code = $1 AND language_iso = $2 AND deleted_at IS NULL`,
        [code, language],
      );
      return (r.rows[0] as TemplateRow) ?? null;
    },
    async section(code, kind, language) {
      const r = await p.query(
        `SELECT mjml_source FROM emailsender.email_template_sections
         WHERE code = $1 AND kind = $2 AND language_iso = ANY($3) AND deleted_at IS NULL
         ORDER BY CASE WHEN language_iso = $4 THEN 0 ELSE 1 END LIMIT 1`,
        [code, kind, [language, "en-US"], language],
      );
      return (r.rows[0]?.mjml_source as string) ?? null;
    },
    async configValue(key) {
      const r = await p.query(`SELECT value FROM emailsender.config_entries WHERE key = $1`, [key]);
      return r.rows[0]?.value as string | undefined;
    },
  };
}

const store = pgCompositionStore(pool);

afterAll(async () => { await pool.end(); });

describe("R3 composition — resolution facts on the live schema", () => {
  it("resolveTemplateWithFallback finds invitation_welcome in en-US directly", async () => {
    const t = await resolveTemplateWithFallback(store, "invitation_welcome", "en-US");
    expect(t.code).toBe("invitation_welcome");
    expect(t.language_iso).toBe("en-US");
    expect(t.content_mjml).toBeTruthy();
  });

  it("language fallback: a missing language resolves to the en-US row (chain end)", async () => {
    const t = await resolveTemplateWithFallback(store, "invitation_welcome", "de-DE");
    expect(t.language_iso).toBe("en-US");
  });

  it("resolveComposition returns 3 non-empty fragments in the template language", async () => {
    const t = await resolveTemplateWithFallback(store, "invitation_welcome", "en-US");
    const comp = await resolveComposition(store, t);
    expect(comp.header).toContain("mj-image");
    expect(comp.content).toContain("Welcome to Primebrick");
    expect(comp.footer).toContain("automated message");
  });

  it("composition fragments render end-to-end with every variable interpolated", async () => {
    const { renderEmail } = await import("../../src/modules/templates/render-pipeline.js");
    const t = await resolveTemplateWithFallback(store, "invitation_welcome", "en-US");
    const comp = await resolveComposition(store, t);
    const out = await renderEmail(comp, {
      display_name: "Mario Rossi",
      welcome_link: "https://app.primebrick.dev/welcome/xyz",
      support_email: "support@primebrick.dev",
    });
    expect(out.html).toContain("Mario Rossi");
    expect(out.html).toContain("welcome/xyz");
    expect(out.html).toContain("logo-mail.png");
    expect(out.html).not.toContain("{{");
    expect(out.text).toContain("Contact support");
  });

  it("text_override wins over auto-generated text", async () => {
    const { renderEmail } = await import("../../src/modules/templates/render-pipeline.js");
    const t = await resolveTemplateWithFallback(store, "invitation_welcome", "en-US");
    const comp = await resolveComposition(store, t);
    const out = await renderEmail(comp, { display_name: "X", welcome_link: "https://x", support_email: "s@x" }, { text_override: "OVERRIDE TEXT" });
    expect(out.text.trim()).toBe("OVERRIDE TEXT");
  });

  it("missing template code throws a precise error", async () => {
    await expect(resolveTemplateWithFallback(store, "no_such_template_xyz", "en-US")).rejects.toThrow(/no_such_template_xyz/);
  });

  it("seeds the org-default transactional communication language config and admin copy", async () => {
    const config = await pool.query(
      `SELECT key, value, type, label_key, description_key, reserved, group_key, deleted_at
         FROM emailsender.config_entries WHERE key = 'default_transactional_communication_language_iso'`,
    );
    expect(config.rows).toHaveLength(1);
    expect(config.rows[0]).toMatchObject({
      value: 'en-US',
      type: 'string',
      label_key: 'emailsender.settings.config.localization.transactional_communication_language.label',
      description_key: 'emailsender.settings.config.localization.transactional_communication_language.description',
      reserved: true,
      deleted_at: null,
    });
    const translations = await pool.query(
      `SELECT key, language, value, deleted_at FROM emailsender.translations
        WHERE key IN (
          'emailsender.settings.config.localization.transactional_communication_language.label',
          'emailsender.settings.config.localization.transactional_communication_language.description'
        )`,
    );
    expect(translations.rows).toHaveLength(14);
    const value = (key: string, language: string) =>
      translations.rows.find((row) => row.key === key && row.language === language)?.value;
    expect(value(config.rows[0].label_key, 'en-US')).toBe('Default transactional communication language');
    expect(value(config.rows[0].description_key, 'en-US')).toBe('Language used for transactional communications when the recipient has no language preference.');
    expect(value(config.rows[0].label_key, 'it-IT')).toBe('Lingua predefinita delle comunicazioni transazionali');
    expect(value(config.rows[0].description_key, 'it-IT')).toBe('Lingua usata per le comunicazioni transazionali quando il destinatario non ha una preferenza di lingua.');
  });

  it("absent language uses org-default as the requested language before availability fallback", async () => {
    const calls: string[] = [];
    const rows = [
      { uuid: "tpl-it", code: "user_locked", language_iso: "it-IT", content_mjml: "<mj-text>it</mj-text>" },
      { uuid: "tpl-en", code: "user_locked", language_iso: "en-US", content_mjml: "<mj-text>en</mj-text>" },
    ];
    const fakeStore = {
      template: async (code: string, language: string) => {
        calls.push(language);
        return rows.find((row) => row.code === code && row.language_iso === language) ?? null;
      },
      section: async () => null,
      configValue: async () => "it-IT",
    };
    const resolved = await resolveTemplateWithFallback(fakeStore, "user_locked", undefined);
    expect(resolved.language_iso).toBe("it-IT");
    expect(calls).toEqual(["it-IT"]);
  });

  it("absent language uses en-US as the requested last resort when no org-default exists", async () => {
    const calls: string[] = [];
    const rows = [
      { uuid: "tpl-en", code: "user_locked", language_iso: "en-US", content_mjml: "<mj-text>en</mj-text>" },
    ];
    const fakeStore = {
      template: async (code: string, language: string) => {
        calls.push(language);
        return rows.find((row) => row.code === code && row.language_iso === language) ?? null;
      },
      section: async () => null,
      configValue: async () => undefined,
    };
    const resolved = await resolveTemplateWithFallback(fakeStore, "user_locked", undefined);
    expect(resolved.language_iso).toBe("en-US");
    expect(calls).toEqual(["en-US"]);
  });
});
