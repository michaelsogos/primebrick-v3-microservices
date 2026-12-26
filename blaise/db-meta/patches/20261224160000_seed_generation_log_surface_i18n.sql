-- Seed i18n for the T7 generation-log user surface columns (ratifica 2026-12-24):
-- status (the staged lifecycle truth) + file_path (the explorer deep-link cell).
-- English seeds the fields; other locales are BE-managed at runtime (standing
-- convention from 20261223142000_seed_blaise_translations.sql).

INSERT INTO blaise.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('blaise.entities.generation_log.fields.status', 'en-GB', 'Status', 'system', 'system'),
  ('blaise.entities.generation_log.fields.file_path', 'en-GB', 'File', 'system', 'system'),
  ('blaise.entities.generation_log.fields.owner_user_uuid', 'en-GB', 'Requested by', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM blaise.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
