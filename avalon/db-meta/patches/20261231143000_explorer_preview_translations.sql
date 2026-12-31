-- explorer read-only preview slice (ratifiche 2026-12-31) — preview chrome
-- translations (en-GB + it-IT). Copy follows the tone-of-voice rule: what the
-- thing does for the user, never implementation jargon.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.files.preview', 'en-GB', 'Preview', 'system', 'system'),
  ('avalon.files.preview', 'it-IT', 'Anteprima', 'system', 'system'),
  ('avalon.files.preview_loading', 'en-GB', 'Loading preview…', 'system', 'system'),
  ('avalon.files.preview_loading', 'it-IT', 'Caricamento anteprima…', 'system', 'system'),
  ('avalon.files.preview_error', 'en-GB', 'The preview could not be loaded. You can still download the file to open it.', 'system', 'system'),
  ('avalon.files.preview_error', 'it-IT', 'Non è stato possibile caricare l''anteprima. Puoi comunque scaricare il file per aprirlo.', 'system', 'system'),
  ('avalon.files.preview_unsupported', 'en-GB', 'Preview is not available for this type of file. Download it to open it with the right application.', 'system', 'system'),
  ('avalon.files.preview_unsupported', 'it-IT', 'L''anteprima non è disponibile per questo tipo di file. Scaricalo per aprirlo con l''applicazione giusta.', 'system', 'system'),
  ('avalon.files.preview_truncated', 'en-GB', 'Only the first rows are shown in preview. Download the file to see it all.', 'system', 'system'),
  ('avalon.files.preview_truncated', 'it-IT', 'In anteprima vengono mostrate solo le prime righe. Scarica il file per vederlo tutto.', 'system', 'system')
ON CONFLICT DO NOTHING;
