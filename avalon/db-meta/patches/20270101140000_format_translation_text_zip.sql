-- format validation translations — the two missing DETECTED-side family tokens.
-- the validator emits family tokens text/zip when the bytes are honestly a
-- plain text or a bare zip archive; the first translation patch seeded the
-- claimed-side document families (docx/xlsx/…) plus a never-emitted
-- plain_text key. These rows close the gap so the row-level reason renders
-- humanized in every language instead of the raw wire token fallback.
INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.files.format.text', 'en-GB', 'plain text', 'system', 'system'),
  ('avalon.files.format.text', 'en-US', 'plain text', 'system', 'system'),
  ('avalon.files.format.text', 'it-IT', 'testo semplice', 'system', 'system'),
  ('avalon.files.format.text', 'de-DE', 'einfacher Text', 'system', 'system'),
  ('avalon.files.format.text', 'fr-FR', 'texte brut', 'system', 'system'),
  ('avalon.files.format.text', 'es-ES', 'texto sin formato', 'system', 'system'),
  ('avalon.files.format.text', 'pt-PT', 'texto simples', 'system', 'system'),
  ('avalon.files.format.zip', 'en-GB', 'ZIP archive', 'system', 'system'),
  ('avalon.files.format.zip', 'en-US', 'ZIP archive', 'system', 'system'),
  ('avalon.files.format.zip', 'it-IT', 'archivio ZIP', 'system', 'system'),
  ('avalon.files.format.zip', 'de-DE', 'ZIP-Archiv', 'system', 'system'),
  ('avalon.files.format.zip', 'fr-FR', 'archive ZIP', 'system', 'system'),
  ('avalon.files.format.zip', 'es-ES', 'archivo ZIP', 'system', 'system'),
  ('avalon.files.format.zip', 'pt-PT', 'arquivo ZIP', 'system', 'system')
ON CONFLICT DO NOTHING;
