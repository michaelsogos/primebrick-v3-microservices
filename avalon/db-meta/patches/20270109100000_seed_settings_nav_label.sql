-- avalon.settings.nav.label — the shell derives this key by convention for the
-- module settings section; it was never seeded in ANY language and rendered raw
-- in the launcher popover (user-reported nav breakage 2026-12-20).

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.settings.nav.label', 'en-GB', 'Storage settings', 'system', 'system'),
  ('avalon.settings.nav.label', 'it-IT', 'Impostazioni storage', 'system', 'system')
ON CONFLICT DO NOTHING;
