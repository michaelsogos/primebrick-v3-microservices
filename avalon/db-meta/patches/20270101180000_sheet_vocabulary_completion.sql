-- sheet-vocabulary completion (batch fix 2027-01-01 sera) — the security sheet
-- rendered RAW KEYS for the format-validation layer and the invalid result:
-- the format-validation wave introduced the layer l2_format_validation and the
-- result value invalid into the scan pipeline, but the sheet vocabulary was
-- seeded in the R7.2 era and never caught up. Copy doctrine: what the fact
-- means for the user, never wire jargon.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.files.security.layer.l2_format_validation', 'en-GB', 'Format validation', 'system', 'system'),
  ('avalon.files.security.layer.l2_format_validation', 'en-US', 'Format validation', 'system', 'system'),
  ('avalon.files.security.layer.l2_format_validation', 'it-IT', 'Validazione formato', 'system', 'system'),
  ('avalon.files.security.layer.l2_format_validation', 'de-DE', 'Formatprüfung', 'system', 'system'),
  ('avalon.files.security.layer.l2_format_validation', 'fr-FR', 'Validation du format', 'system', 'system'),
  ('avalon.files.security.layer.l2_format_validation', 'es-ES', 'Validación de formato', 'system', 'system'),
  ('avalon.files.security.layer.l2_format_validation', 'pt-PT', 'Validação de formato', 'system', 'system'),
  ('avalon.files.security.result.invalid', 'en-GB', 'Invalid format', 'system', 'system'),
  ('avalon.files.security.result.invalid', 'en-US', 'Invalid format', 'system', 'system'),
  ('avalon.files.security.result.invalid', 'it-IT', 'Formato non valido', 'system', 'system'),
  ('avalon.files.security.result.invalid', 'de-DE', 'Ungültiges Format', 'system', 'system'),
  ('avalon.files.security.result.invalid', 'fr-FR', 'Format non valide', 'system', 'system'),
  ('avalon.files.security.result.invalid', 'es-ES', 'Formato no válido', 'system', 'system'),
  ('avalon.files.security.result.invalid', 'pt-PT', 'Formato inválido', 'system', 'system')
ON CONFLICT DO NOTHING;
