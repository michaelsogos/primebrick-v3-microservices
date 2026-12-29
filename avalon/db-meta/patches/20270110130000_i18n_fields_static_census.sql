-- P12 wave-2 — field labels esposte dal meta endpoint ma mai seedate.
-- Censimento statico spec M5: crm customer (FLE email/tax_code + anonymized_at),
-- avalon file.folder_path, py_boilerplate test entities. Senza queste chiavi
-- le tabelle meta-driven mostrano la chiave tecnica raw all'utente.
INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('avalon.entities.file.fields.folder_path', 'de-DE', 'Ordner', 'system', 'system'),
  ('avalon.entities.file.fields.folder_path', 'en-GB', 'Folder', 'system', 'system'),
  ('avalon.entities.file.fields.folder_path', 'en-US', 'Folder', 'system', 'system'),
  ('avalon.entities.file.fields.folder_path', 'es-ES', 'Carpeta', 'system', 'system'),
  ('avalon.entities.file.fields.folder_path', 'fr-FR', 'Dossier', 'system', 'system'),
  ('avalon.entities.file.fields.folder_path', 'it-IT', 'Cartella', 'system', 'system'),
  ('avalon.entities.file.fields.folder_path', 'pt-PT', 'Pasta', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM avalon.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
