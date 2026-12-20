-- files-personal slice — nav leaf label translations (en-GB + it-IT).
-- The leaf /avalon/files/personal is the first kind:"explorer" host-rendered
-- surface: the user-facing name is the product name, never the mechanism.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.nav.files_personal', 'en-GB', 'My files', 'system', 'system'),
  ('avalon.nav.files_personal', 'it-IT', 'I miei file', 'system', 'system')
ON CONFLICT DO NOTHING;
