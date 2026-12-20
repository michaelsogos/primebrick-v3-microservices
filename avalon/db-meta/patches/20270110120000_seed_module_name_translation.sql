-- avalon module display-name label key (vault-kms-ceremony-ux lane, 2026-12-20):
-- the launcher/sidebar module label is translation-key-driven across the
-- platform (herald.module.name precedent); avalon registered a hardcoded
-- stale pre-rename "Storage Service" with NO label_key — the popover showed
-- the raw stale string. The brick name is the user-facing label verbatim,
-- herald precedent, all seven languages.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.module.name', 'en-GB', 'Avalon', 'system', 'system'),
  ('avalon.module.name', 'en-US', 'Avalon', 'system', 'system'),
  ('avalon.module.name', 'it-IT', 'Avalon', 'system', 'system'),
  ('avalon.module.name', 'fr-FR', 'Avalon', 'system', 'system'),
  ('avalon.module.name', 'es-ES', 'Avalon', 'system', 'system'),
  ('avalon.module.name', 'de-DE', 'Avalon', 'system', 'system'),
  ('avalon.module.name', 'pt-PT', 'Avalon', 'system', 'system')
ON CONFLICT DO NOTHING;
