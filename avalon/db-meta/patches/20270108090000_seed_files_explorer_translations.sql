-- files-personal slice — explorer chrome translations (en-GB + it-IT).
-- The explorer archetype is host-rendered, but its product copy is BE-owned
-- per doctrine (avalon.files.* namespace follows the owning module). Copy
-- follows the tone-of-voice rule: what the action does for the user.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.files.new_folder', 'en-GB', 'New folder', 'system', 'system'),
  ('avalon.files.new_folder', 'it-IT', 'Nuova cartella', 'system', 'system'),
  ('avalon.files.new_folder_placeholder', 'en-GB', 'Folder name', 'system', 'system'),
  ('avalon.files.new_folder_placeholder', 'it-IT', 'Nome della cartella', 'system', 'system'),
  ('avalon.files.create', 'en-GB', 'Create', 'system', 'system'),
  ('avalon.files.create', 'it-IT', 'Crea', 'system', 'system'),
  ('avalon.files.upload', 'en-GB', 'Upload', 'system', 'system'),
  ('avalon.files.upload', 'it-IT', 'Carica', 'system', 'system'),
  ('avalon.files.download', 'en-GB', 'Download', 'system', 'system'),
  ('avalon.files.download', 'it-IT', 'Scarica', 'system', 'system'),
  ('avalon.files.delete', 'en-GB', 'Delete', 'system', 'system'),
  ('avalon.files.delete', 'it-IT', 'Elimina', 'system', 'system'),
  ('avalon.files.delete_confirm', 'en-GB', 'This file will be permanently deleted.', 'system', 'system'),
  ('avalon.files.delete_confirm', 'it-IT', 'Questo file verrà eliminato definitivamente.', 'system', 'system'),
  ('avalon.files.empty', 'en-GB', 'This folder is empty. Upload a file to get started.', 'system', 'system'),
  ('avalon.files.empty', 'it-IT', 'Questa cartella è vuota. Carica un file per iniziare.', 'system', 'system'),
  ('avalon.files.column_name', 'en-GB', 'Name', 'system', 'system'),
  ('avalon.files.column_name', 'it-IT', 'Nome', 'system', 'system'),
  ('avalon.files.column_size', 'en-GB', 'Size', 'system', 'system'),
  ('avalon.files.column_size', 'it-IT', 'Dimensione', 'system', 'system'),
  ('avalon.files.column_type', 'en-GB', 'Type', 'system', 'system'),
  ('avalon.files.column_type', 'it-IT', 'Tipo', 'system', 'system')
ON CONFLICT DO NOTHING;
