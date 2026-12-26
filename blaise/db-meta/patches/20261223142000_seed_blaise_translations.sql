-- Seed blaise.translations — module label (7 languages, launcher-visible)
-- + entity labels + auto-derived nav keys. Key convention:
-- `<code>.entities.<entity>.{singular|plural|fields.<col>}` (the namespace
-- the metas declare via entities_ns:"blaise") and `<code>.<table>.nav[.create]`
-- for the host-rendered entity list archetypes. English seeds the fields;
-- other locales are BE-managed at runtime.

INSERT INTO blaise.translations (key, language, value, created_by, updated_by)
VALUES
  ('blaise.module.name', 'en-GB', 'Documents', 'system', 'system'),
  ('blaise.module.name', 'en-US', 'Documents', 'system', 'system'),
  ('blaise.module.name', 'it-IT', 'Documenti', 'system', 'system'),
  ('blaise.module.name', 'de-DE', 'Dokumente', 'system', 'system'),
  ('blaise.module.name', 'es-ES', 'Documentos', 'system', 'system'),
  ('blaise.module.name', 'fr-FR', 'Documents', 'system', 'system'),
  ('blaise.module.name', 'pt-PT', 'Documentos', 'system', 'system'),

  ('blaise.document_templates.nav', 'en-GB', 'Document templates', 'system', 'system'),
  ('blaise.document_templates.nav.create', 'en-GB', 'New template', 'system', 'system'),
  ('blaise.generation_requests.nav', 'en-GB', 'Generation requests', 'system', 'system'),
  ('blaise.generation_requests.nav.create', 'en-GB', 'New request', 'system', 'system'),
  ('blaise.generation_logs.nav', 'en-GB', 'Generation log', 'system', 'system'),
  ('blaise.generation_logs.nav.create', 'en-GB', 'New log entry', 'system', 'system'),

  ('blaise.entities.document_template.singular', 'en-GB', 'Document template', 'system', 'system'),
  ('blaise.entities.document_template.plural', 'en-GB', 'Document templates', 'system', 'system'),
  ('blaise.entities.document_template.fields.code', 'en-GB', 'Code', 'system', 'system'),
  ('blaise.entities.document_template.fields.language_iso', 'en-GB', 'Language', 'system', 'system'),
  ('blaise.entities.document_template.fields.name', 'en-GB', 'Name', 'system', 'system'),
  ('blaise.entities.document_template.fields.description', 'en-GB', 'Description', 'system', 'system'),
  ('blaise.entities.document_template.fields.enabled', 'en-GB', 'Enabled', 'system', 'system'),
  ('blaise.entities.document_template.fields.updated_at', 'en-GB', 'Updated', 'system', 'system'),

  ('blaise.entities.generation_request.singular', 'en-GB', 'Generation request', 'system', 'system'),
  ('blaise.entities.generation_request.plural', 'en-GB', 'Generation requests', 'system', 'system'),
  ('blaise.entities.generation_request.fields.status', 'en-GB', 'Status', 'system', 'system'),
  ('blaise.entities.generation_request.fields.template_uuid', 'en-GB', 'Template', 'system', 'system'),
  ('blaise.entities.generation_request.fields.requester_user_uuid', 'en-GB', 'Requested by', 'system', 'system'),
  ('blaise.entities.generation_request.fields.attempts', 'en-GB', 'Attempts', 'system', 'system'),
  ('blaise.entities.generation_request.fields.error', 'en-GB', 'Error', 'system', 'system'),
  ('blaise.entities.generation_request.fields.finished_at', 'en-GB', 'Finished', 'system', 'system'),
  ('blaise.entities.generation_request.fields.updated_at', 'en-GB', 'Updated', 'system', 'system'),

  ('blaise.entities.generation_log.singular', 'en-GB', 'Generation log entry', 'system', 'system'),
  ('blaise.entities.generation_log.plural', 'en-GB', 'Generation log', 'system', 'system'),
  ('blaise.entities.generation_log.fields.template_uuid', 'en-GB', 'Template', 'system', 'system'),
  ('blaise.entities.generation_log.fields.template_sha256', 'en-GB', 'Template fingerprint', 'system', 'system'),
  ('blaise.entities.generation_log.fields.delivery_channel', 'en-GB', 'Delivery channel', 'system', 'system'),
  ('blaise.entities.generation_log.fields.delivery_state', 'en-GB', 'Delivery state', 'system', 'system'),
  ('blaise.entities.generation_log.fields.page_count', 'en-GB', 'Pages', 'system', 'system'),
  ('blaise.entities.generation_log.fields.duration_ms', 'en-GB', 'Duration (ms)', 'system', 'system'),
  ('blaise.entities.generation_log.fields.error', 'en-GB', 'Error', 'system', 'system'),
  ('blaise.entities.generation_log.fields.updated_at', 'en-GB', 'Updated', 'system', 'system')
ON CONFLICT DO NOTHING;
