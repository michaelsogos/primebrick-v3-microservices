-- rename cure CTA — the mismatch-resolution action label inside the
-- security sheet (wave B cura, ordine verbatim utente 2027-01-01).

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.files.rename_cure_cta', 'en-GB', 'Rename to resolve', 'system', 'system'),
  ('avalon.files.rename_cure_cta', 'en-US', 'Rename to resolve', 'system', 'system'),
  ('avalon.files.rename_cure_cta', 'it-IT', 'Rinomina per risolvere', 'system', 'system'),
  ('avalon.files.rename_cure_cta', 'de-DE', 'Zum Beheben umbenennen', 'system', 'system'),
  ('avalon.files.rename_cure_cta', 'fr-FR', 'Renommer pour résoudre', 'system', 'system'),
  ('avalon.files.rename_cure_cta', 'es-ES', 'Renombrar para resolver', 'system', 'system'),
  ('avalon.files.rename_cure_cta', 'pt-PT', 'Renomear para resolver', 'system', 'system')
ON CONFLICT DO NOTHING;
