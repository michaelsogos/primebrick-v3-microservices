-- seed_reason_companion_translations — nav + column label translations for the
-- two auto-derived @ReasonOf companion entities of customer.deleted_at:
--
--   crm.customers_deleted_at_reasons.nav / crm.customers_deleted_at_reason_graphs.nav
--     — the settings-nav leaves (vertical paths /crm/settings/customers/deleted_at/*);
--   crm.entities.customer_deleted_at_reasons.fields.{code,label_key,sort}
--   crm.entities.customer_deleted_at_reason_graph.fields.{code,condition,value,sort}
--     — the dict-page column headers.
--
-- Copy follows the existing dict precedent (short plural noun phrases for nav,
-- the same per-field values already seeded for account_kind/customer) in the six
-- languages of the feature's own seed patch: de-DE, en-GB, en-US, es-ES, fr-FR, it-IT.

SELECT pg_catalog.setval('crm.translations_id_seq', (SELECT max(id) FROM crm.translations));

INSERT INTO crm.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version) VALUES
  (uuidv7(), 'crm.customers_deleted_at_reasons.nav', 'de-DE', 'Löschgründe', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.customers_deleted_at_reasons.nav', 'en-GB', 'Deletion reasons', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.customers_deleted_at_reasons.nav', 'en-US', 'Deletion reasons', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.customers_deleted_at_reasons.nav', 'es-ES', 'Motivos de eliminación', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.customers_deleted_at_reasons.nav', 'fr-FR', 'Motifs de suppression', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.customers_deleted_at_reasons.nav', 'it-IT', 'Motivi di eliminazione', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.customers_deleted_at_reason_graphs.nav', 'de-DE', 'Regeln für Löschgründe', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.customers_deleted_at_reason_graphs.nav', 'en-GB', 'Deletion reason rules', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.customers_deleted_at_reason_graphs.nav', 'en-US', 'Deletion reason rules', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.customers_deleted_at_reason_graphs.nav', 'es-ES', 'Reglas de motivos de eliminación', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.customers_deleted_at_reason_graphs.nav', 'fr-FR', 'Règles des motifs de suppression', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.customers_deleted_at_reason_graphs.nav', 'it-IT', 'Regole dei motivi di eliminazione', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.code', 'de-DE', 'Code', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.code', 'en-GB', 'Code', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.code', 'en-US', 'Code', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.code', 'es-ES', 'Código', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.code', 'fr-FR', 'Code', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.code', 'it-IT', 'Codice', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.label_key', 'de-DE', 'Bezeichnungsschlüssel', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.label_key', 'en-GB', 'Label key', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.label_key', 'en-US', 'Label key', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.label_key', 'es-ES', 'Clave de etiqueta', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.label_key', 'fr-FR', 'Clé de libellé', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.label_key', 'it-IT', 'Chiave etichetta', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.sort', 'de-DE', 'Reihenfolge', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.sort', 'en-GB', 'Sort', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.sort', 'en-US', 'Sort', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.sort', 'es-ES', 'Orden', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.sort', 'fr-FR', 'Tri', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reasons.fields.sort', 'it-IT', 'Ordine', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.code', 'de-DE', 'Code', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.code', 'en-GB', 'Code', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.code', 'en-US', 'Code', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.code', 'es-ES', 'Código', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.code', 'fr-FR', 'Code', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.code', 'it-IT', 'Codice', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.condition', 'de-DE', 'Bedingung', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.condition', 'en-GB', 'Condition', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.condition', 'en-US', 'Condition', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.condition', 'es-ES', 'Condición', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.condition', 'fr-FR', 'Condition', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.condition', 'it-IT', 'Condizione', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.value', 'de-DE', 'Wert', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.value', 'en-GB', 'Value', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.value', 'en-US', 'Value', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.value', 'es-ES', 'Valor', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.value', 'fr-FR', 'Valeur', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.value', 'it-IT', 'Valore', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.sort', 'de-DE', 'Reihenfolge', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.sort', 'en-GB', 'Sort', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.sort', 'en-US', 'Sort', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.sort', 'es-ES', 'Orden', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.sort', 'fr-FR', 'Tri', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1),
  (uuidv7(), 'crm.entities.customer_deleted_at_reason_graph.fields.sort', 'it-IT', 'Ordine', '2026-12-02 12:30:00+00', 'initial-setup', '2026-12-02 12:30:00+00', 'initial-setup', 1);
