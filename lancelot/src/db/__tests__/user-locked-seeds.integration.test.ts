/**
 * USER_LOCKED seed contract — live DB integration spec.
 *
 * This spec is intentionally database-backed: seeds are domain data, so the
 * definitive proof is the migrated database state, not the patch text.
 * COMM-only correction: the mistaken BE/system `default_language_iso` seed is
 * retired hard; USER_LOCKED public event translations remain.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const LANGUAGES = ["de-DE", "en-GB", "en-US", "es-ES", "fr-FR", "it-IT", "pt-PT"] as const;
const MIGRATION_ACTOR = "migration-user-locked-language";

const EVENT_VALUES: Record<string, Record<(typeof LANGUAGES)[number], string>> = {
  "app.events.user_locked.label": {
    "de-DE": "Benutzer gesperrt",
    "en-GB": "User locked",
    "en-US": "User locked",
    "es-ES": "Usuario bloqueado",
    "fr-FR": "Utilisateur verrouillé",
    "it-IT": "Utente bloccato",
    "pt-PT": "Utilizador bloqueado",
  },
  "app.events.user_locked.desc": {
    "de-DE": "Ein Benutzerkonto wurde nach wiederholten fehlgeschlagenen Anmeldeversuchen gesperrt.",
    "en-GB": "A user account was locked after repeated failed sign-in attempts.",
    "en-US": "A user account was locked after repeated failed sign-in attempts.",
    "es-ES": "Una cuenta de usuario se bloqueó tras repetidos intentos de inicio de sesión fallidos.",
    "fr-FR": "Un compte utilisateur a été verrouillé après plusieurs tentatives de connexion échouées.",
    "it-IT": "L'account utente è stato bloccato dopo ripetuti tentativi di accesso non riusciti.",
    "pt-PT": "Uma conta de utilizador foi bloqueada após tentativas repetidas de início de sessão falhadas.",
  },
};

const CONFIG_LABEL_KEY = "system.settings.config.localization.default_language_iso.label";
const CONFIG_DESC_KEY = "system.settings.config.localization.default_language_iso.description";

let configRows: any[] = [];
let auditRows: any[] = [];
let publicTranslationRows: any[] = [];
let systemTranslationRows: any[] = [];
let misplacedRows: any[] = [];

beforeAll(async () => {
  configRows = (
    await pool.query(
      `SELECT uuid::text, key, value, type, type_config, label_key, description_key, reserved, group_key,
              created_by, updated_by, version, deleted_at
         FROM system.config_entries
        WHERE key = 'default_language_iso'`,
    )
  ).rows;
  auditRows = (
    await pool.query(
      `SELECT a.entity_uuid::text, a.action, a.changed_by, a.version, a.delta
         FROM system.config_entries_audit a
        WHERE a.delta->'key'->>'new' = 'default_language_iso'
           OR a.entity_uuid IN (
             SELECT c.uuid FROM system.config_entries c WHERE c.key = 'default_language_iso'
           )`,
    )
  ).rows;
  publicTranslationRows = (
    await pool.query(
      `SELECT key, language, value, created_by, updated_by, version, deleted_at
         FROM public.translations
        WHERE key IN ('app.events.user_locked.label', 'app.events.user_locked.desc')
        ORDER BY key, language`,
    )
  ).rows;
  systemTranslationRows = (
    await pool.query(
      `SELECT key, language, value, created_by, updated_by, version, deleted_at
         FROM system.translations
        WHERE key IN ($1, $2)
        ORDER BY key, language`,
      [CONFIG_LABEL_KEY, CONFIG_DESC_KEY],
    )
  ).rows;
  misplacedRows = (
    await pool.query(
      `SELECT 'public' AS schema, key, language FROM public.translations
        WHERE key IN ($1, $2)
       UNION ALL
       SELECT 'system' AS schema, key, language FROM system.translations
        WHERE key IN ('app.events.user_locked.label', 'app.events.user_locked.desc')`,
      [CONFIG_LABEL_KEY, CONFIG_DESC_KEY],
    )
  ).rows;
});

afterAll(async () => {
  await pool.end();
});

describe("USER_LOCKED seed migration — COMM-only correction", () => {
  it("retires the mistaken BE/system default_language_iso config row with a hard delete", () => {
    expect(configRows).toEqual([]);
  });

  it("retires the audit twin of the mistaken SQL-seeded config entry", () => {
    expect(auditRows).toEqual([]);
  });

  it("keeps USER_LOCKED event label and description in public app translations for all seven languages", () => {
    expect(publicTranslationRows).toHaveLength(14);
    for (const [key, byLanguage] of Object.entries(EVENT_VALUES)) {
      for (const language of LANGUAGES) {
        const row = publicTranslationRows.find((r) => r.key === key && r.language === language);
        expect(row, `${key}/${language}`).toMatchObject({
          value: byLanguage[language],
          created_by: MIGRATION_ACTOR,
          updated_by: MIGRATION_ACTOR,
          version: 1,
          deleted_at: null,
        });
      }
    }
  });

  it("retires the misplaced BE/system default-language admin copy from system translations", () => {
    expect(systemTranslationRows).toEqual([]);
  });

  it("keeps app and system translation namespaces segregated", () => {
    expect(misplacedRows).toEqual([]);
  });
});
