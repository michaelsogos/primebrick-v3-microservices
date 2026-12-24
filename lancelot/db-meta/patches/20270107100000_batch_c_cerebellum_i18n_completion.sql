-- BATCH C COMPLETION (ai-module-vertical-stream): the cerebellum name
-- derivation made `name` a translation KEY (`app.smart.<assistant_key>.
-- ai.cerebellum_name`), but the catalog rows were never migrated — the
-- json_config key had zero rows and the translation assistant never had
-- any. Every consumer rendering `$t(name)` fell back to the raw key, and
-- the generated en-GB fallback artifact (regenerated from this table on
-- every predev/prebuild) reverted the hand-fix. The DB is the single
-- source of truth — this patch is the migration Batch C owed it.
--
-- 1. The json key rename rides the canonical assistant_key namespace
--    (`json` → `json_config` — the assistant_key verbatim). The old rows
--    are orphaned since the normalization (nothing references them), so
--    this is a rename, never a copy.

UPDATE public.translations
SET key = 'app.smart.json_config.ai.cerebellum_name',
    updated_at = now(),
    updated_by = 'migration-batch-c-i18n-completion'
WHERE key = 'app.smart.json.ai.cerebellum_name';

-- 2. The translation assistant never had catalog rows at all — copy
--    mirrors the sibling configurator pattern in all seven languages.

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'app.smart.translation.ai.cerebellum_name', v.language, v.value, now(), 'migration-batch-c-i18n-completion', now(), 'migration-batch-c-i18n-completion', 1
FROM (VALUES
  ('en-GB', 'Translation Configurator'),
  ('en-US', 'Translation Configurator'),
  ('it-IT', 'Configuratore Traduzioni'),
  ('fr-FR', 'Configurateur de Traductions'),
  ('es-ES', 'Configurador de Traducciones'),
  ('de-DE', 'Übersetzungs-Konfigurator'),
  ('pt-PT', 'Configurador de Traduções')
) AS v(language, value)
WHERE NOT EXISTS (
  SELECT 1 FROM public.translations t
  WHERE t.key = 'app.smart.translation.ai.cerebellum_name' AND t.language = v.language
);
