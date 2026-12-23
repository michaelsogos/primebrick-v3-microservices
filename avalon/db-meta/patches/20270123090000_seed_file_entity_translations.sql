-- drive-explorer slice — the file entity's meta-driven vocabulary (en-GB + it-IT).
-- The served meta references avalon.entities.file.fields.* label keys; the
-- machine renders column headers/actions from translations alone — a missing
-- key renders the raw key, never a fallback invention. Copy follows the
-- tone-of-voice rule: what the fact means for the user, never wire jargon.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.entities.file.singular', 'en-GB', 'File', 'system', 'system'),
  ('avalon.entities.file.singular', 'it-IT', 'File', 'system', 'system'),
  ('avalon.entities.file.plural', 'en-GB', 'Files', 'system', 'system'),
  ('avalon.entities.file.plural', 'it-IT', 'File', 'system', 'system'),
  ('avalon.entities.file.fields.key', 'en-GB', 'Name', 'system', 'system'),
  ('avalon.entities.file.fields.key', 'it-IT', 'Nome', 'system', 'system'),
  ('avalon.entities.file.fields.size_bytes', 'en-GB', 'Size', 'system', 'system'),
  ('avalon.entities.file.fields.size_bytes', 'it-IT', 'Dimensione', 'system', 'system'),
  ('avalon.entities.file.fields.mime', 'en-GB', 'Type', 'system', 'system'),
  ('avalon.entities.file.fields.mime', 'it-IT', 'Tipo', 'system', 'system'),
  ('avalon.entities.file.fields.scan_state', 'en-GB', 'Scan status', 'system', 'system'),
  ('avalon.entities.file.fields.scan_state', 'it-IT', 'Stato della scansione', 'system', 'system'),
  ('avalon.entities.file.fields.visibility', 'en-GB', 'Visibility', 'system', 'system'),
  ('avalon.entities.file.fields.visibility', 'it-IT', 'Visibilità', 'system', 'system'),
  ('avalon.entities.file.fields.created_at', 'en-GB', 'Created', 'system', 'system'),
  ('avalon.entities.file.fields.created_at', 'it-IT', 'Creato il', 'system', 'system'),
  ('avalon.entities.file.fields.updated_at', 'en-GB', 'Updated', 'system', 'system'),
  ('avalon.entities.file.fields.updated_at', 'it-IT', 'Aggiornato il', 'system', 'system'),
  ('avalon.entities.file.fields.namespace_uuid', 'en-GB', 'Storage space', 'system', 'system'),
  ('avalon.entities.file.fields.namespace_uuid', 'it-IT', 'Spazio di archiviazione', 'system', 'system'),
  ('avalon.entities.file.fields.owner_user_uuid', 'en-GB', 'Owner', 'system', 'system'),
  ('avalon.entities.file.fields.owner_user_uuid', 'it-IT', 'Proprietario', 'system', 'system'),
  ('avalon.entities.file.fields.org_uuid', 'en-GB', 'Organization', 'system', 'system'),
  ('avalon.entities.file.fields.org_uuid', 'it-IT', 'Organizzazione', 'system', 'system'),
  ('avalon.entities.file.fields.owning_module', 'en-GB', 'Owning module', 'system', 'system'),
  ('avalon.entities.file.fields.owning_module', 'it-IT', 'Modulo proprietario', 'system', 'system'),
  ('avalon.entities.file.fields.current_version_uuid', 'en-GB', 'Current version', 'system', 'system'),
  ('avalon.entities.file.fields.current_version_uuid', 'it-IT', 'Versione corrente', 'system', 'system'),
  ('avalon.entities.file.fields.retention_until', 'en-GB', 'Retained until', 'system', 'system'),
  ('avalon.entities.file.fields.retention_until', 'it-IT', 'Conservato fino al', 'system', 'system'),
  ('avalon.entities.file.fields.retention_mode', 'en-GB', 'Retention mode', 'system', 'system'),
  ('avalon.entities.file.fields.retention_mode', 'it-IT', 'Modalità di conservazione', 'system', 'system'),
  ('avalon.entities.file.fields.legal_hold', 'en-GB', 'Legal hold', 'system', 'system'),
  ('avalon.entities.file.fields.legal_hold', 'it-IT', 'Blocco legale', 'system', 'system'),
  ('avalon.entities.file.fields.metadata', 'en-GB', 'Metadata', 'system', 'system'),
  ('avalon.entities.file.fields.metadata', 'it-IT', 'Metadati', 'system', 'system')
ON CONFLICT DO NOTHING;
