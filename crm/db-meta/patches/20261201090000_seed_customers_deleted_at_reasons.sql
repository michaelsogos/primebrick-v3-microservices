-- Seed: customers delete-reason vocabulary + the canonical reason-graph path.
--
-- The @ReasonOf("deleted_at") binding on crm.customers auto-derives two dict
-- companion tables. This patch seeds their initial user-organized content:
--   1. vocabulary rows (customers_deleted_at_reasons) — the starter set the
--      user can then organize freely (rows added later enter the `all`
--      path automatically, soft-deleted rows exit automatically);
--   2. ONE graph path (customers_deleted_at_reason_graph): when deleted_at
--      becomes set (the delete transition) the dialog offers the WHOLE
--      active vocabulary — value {kind:all}, never a materialized list.
--      Everything else falls into the implicit null default — no reason
--      asked on restore unless the user adds a path.
--   3. translations for the 6 vocabulary keys + the reason column label
--      in the canonical 7 languages.
-- Dict rows are audited — the audit twin inserts are mandatory doctrine.

-- ── vocabulary rows ──────────────────────────────────────────────────────
INSERT INTO crm.customers_deleted_at_reasons (uuid, code, label_key, sort, created_at, created_by, updated_at, updated_by, version) VALUES
  ('019aca10-0001-7000-8000-000000000001', 'no_longer_needed',  'crm.entities.customers_deleted_at_reason.rows.no_longer_needed',  10, '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  ('019aca10-0002-7000-8000-000000000002', 'duplicate',        'crm.entities.customers_deleted_at_reason.rows.duplicate',        20, '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  ('019aca10-0003-7000-8000-000000000003', 'created_by_error', 'crm.entities.customers_deleted_at_reason.rows.created_by_error', 30, '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  ('019aca10-0004-7000-8000-000000000004', 'merged',           'crm.entities.customers_deleted_at_reason.rows.merged',           40, '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  ('019aca10-0005-7000-8000-000000000005', 'gdpr_request',     'crm.entities.customers_deleted_at_reason.rows.gdpr_request',     50, '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  ('019aca10-0006-7000-8000-000000000006', 'other',            'crm.entities.customers_deleted_at_reason.rows.other',            60, '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1);

-- ── the canonical graph path — delete transition offers the whole vocabulary ──
INSERT INTO crm.customers_deleted_at_reason_graph (uuid, code, sort, condition, value, created_at, created_by, updated_at, updated_by, version) VALUES
  ('019aca10-0100-7000-8000-000000000100', 'delete', 10,
   '{"field": "deleted_at", "op": "IS NOT NULL"}'::jsonb,
   '{"kind": "all"}'::jsonb,
   '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1);

-- ── mandatory audit rows (uuid-PK audit shape — no entity_id) ────────────
INSERT INTO crm.customers_deleted_at_reasons_audit (entity_uuid, action, changed_at, changed_by, version, delta)
SELECT t.uuid, 'INSERT', t.created_at, 'initial-setup', t.version,
  jsonb_strip_nulls((SELECT jsonb_object_agg(kv.key, jsonb_build_object('old', null, 'new', kv.value)) FROM jsonb_each(to_jsonb(t)) kv))
FROM crm.customers_deleted_at_reasons t
WHERE NOT EXISTS (SELECT 1 FROM crm.customers_deleted_at_reasons_audit a WHERE a.entity_uuid = t.uuid);

INSERT INTO crm.customers_deleted_at_reason_graph_audit (entity_uuid, action, changed_at, changed_by, version, delta)
SELECT t.uuid, 'INSERT', t.created_at, 'initial-setup', t.version,
  jsonb_strip_nulls((SELECT jsonb_object_agg(kv.key, jsonb_build_object('old', null, 'new', kv.value)) FROM jsonb_each(to_jsonb(t)) kv))
FROM crm.customers_deleted_at_reason_graph t
WHERE NOT EXISTS (SELECT 1 FROM crm.customers_deleted_at_reason_graph_audit a WHERE a.entity_uuid = t.uuid);

-- ── translations — 6 vocabulary keys + the reason column label, 7 languages ──
-- The identity sequence lags behind max(id): historical seeds inserted
-- explicit ids (OVERRIDING SYSTEM VALUE) without realigning it. Realign
-- before inserting — sequence-generated ids must never collide.
SELECT pg_catalog.setval('crm.translations_id_seq', (SELECT max(id) FROM crm.translations));
INSERT INTO crm.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version) VALUES
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.no_longer_needed', 'en-GB', 'No longer needed', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.no_longer_needed', 'en-US', 'No longer needed', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.no_longer_needed', 'it-IT', 'Non più necessario', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.no_longer_needed', 'fr-FR', 'Plus nécessaire', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.no_longer_needed', 'es-ES', 'Ya no es necesario', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.no_longer_needed', 'de-DE', 'Nicht mehr benötigt', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.no_longer_needed', 'pt-PT', 'Já não é necessário', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.duplicate', 'en-GB', 'Duplicate', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.duplicate', 'en-US', 'Duplicate', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.duplicate', 'it-IT', 'Duplicato', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.duplicate', 'fr-FR', 'Doublon', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.duplicate', 'es-ES', 'Duplicado', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.duplicate', 'de-DE', 'Duplikat', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.duplicate', 'pt-PT', 'Duplicado', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.created_by_error', 'en-GB', 'Created by error', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.created_by_error', 'en-US', 'Created by error', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.created_by_error', 'it-IT', 'Creato per errore', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.created_by_error', 'fr-FR', 'Créé par erreur', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.created_by_error', 'es-ES', 'Creado por error', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.created_by_error', 'de-DE', 'Versehentlich erstellt', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.created_by_error', 'pt-PT', 'Criado por erro', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.merged', 'en-GB', 'Merged into another customer', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.merged', 'en-US', 'Merged into another customer', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.merged', 'it-IT', 'Fuso in un altro cliente', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.merged', 'fr-FR', 'Fusionné dans un autre client', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.merged', 'es-ES', 'Fusionado en otro cliente', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.merged', 'de-DE', 'Mit einem anderen Kunden zusammengeführt', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.merged', 'pt-PT', 'Fundido noutro cliente', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.gdpr_request', 'en-GB', 'Privacy request (GDPR)', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.gdpr_request', 'en-US', 'Privacy request (GDPR)', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.gdpr_request', 'it-IT', 'Richiesta privacy (GDPR)', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.gdpr_request', 'fr-FR', 'Demande de confidentialité (RGPD)', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.gdpr_request', 'es-ES', 'Solicitud de privacidad (RGPD)', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.gdpr_request', 'de-DE', 'Datenschutzanfrage (DSGVO)', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.gdpr_request', 'pt-PT', 'Pedido de privacidade (RGPD)', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.other', 'en-GB', 'Other', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.other', 'en-US', 'Other', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.other', 'it-IT', 'Altro', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.other', 'fr-FR', 'Autre', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.other', 'es-ES', 'Otro', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.other', 'de-DE', 'Sonstiges', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customers_deleted_at_reason.rows.other', 'pt-PT', 'Outro', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer.fields.deleted_at_reason', 'en-GB', 'Deletion reason', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer.fields.deleted_at_reason', 'en-US', 'Deletion reason', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer.fields.deleted_at_reason', 'it-IT', 'Motivo dell''eliminazione', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer.fields.deleted_at_reason', 'fr-FR', 'Motif de suppression', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer.fields.deleted_at_reason', 'es-ES', 'Motivo de eliminación', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer.fields.deleted_at_reason', 'de-DE', 'Löschgrund', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer.fields.deleted_at_reason', 'pt-PT', 'Motivo da eliminação', '2026-12-01 09:00:00+00', 'initial-setup', '2026-12-01 09:00:00+00', 'initial-setup', 1);
