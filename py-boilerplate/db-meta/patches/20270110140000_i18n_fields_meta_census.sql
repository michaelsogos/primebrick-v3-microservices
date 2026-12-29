-- P12 wave-3 — field labels esposte dal meta endpoint e mai seedate.
-- Censimento autenticato completo post-M5: sequence machinery in tutti gli schemi,
-- avalon domain (object/quarantine/scan), herald email_template, bedivere
-- compliance_artifact, GDPR anonymized_at. Precedenti riusati verbatim per
-- coerenza lessicale + authoring fresco per i domini di sicurezza/storage/email.
INSERT INTO py_boilerplate.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.code', 'de-DE', 'Code', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.code', 'en-GB', 'Code', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.code', 'en-US', 'Code', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.code', 'es-ES', 'Código', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.code', 'fr-FR', 'Code', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.code', 'it-IT', 'Codice', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.code', 'pt-PT', 'Código', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.condition', 'de-DE', 'Bedingung', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.condition', 'en-GB', 'Condition', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.condition', 'en-US', 'Condition', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.condition', 'es-ES', 'Condición', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.condition', 'fr-FR', 'Condition', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.condition', 'it-IT', 'Condizione', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.condition', 'pt-PT', 'Condição', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.sort', 'de-DE', 'Sortierung', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.sort', 'en-GB', 'Sort', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.sort', 'en-US', 'Sort', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.sort', 'es-ES', 'Orden', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.sort', 'fr-FR', 'Tri', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.sort', 'it-IT', 'Ordine', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.sort', 'pt-PT', 'Ordenação', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.value', 'de-DE', 'Wert', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.value', 'en-GB', 'Value', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.value', 'en-US', 'Value', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.value', 'es-ES', 'Valor', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.value', 'fr-FR', 'Valeur', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.value', 'it-IT', 'Valore', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.fields.value', 'pt-PT', 'Valor', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.code', 'de-DE', 'Code', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.code', 'en-GB', 'Code', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.code', 'en-US', 'Code', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.code', 'es-ES', 'Código', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.code', 'fr-FR', 'Code', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.code', 'it-IT', 'Codice', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.code', 'pt-PT', 'Código', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.label_key', 'de-DE', 'Übersetzung der Bezeichnung', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.label_key', 'en-GB', 'Label translation', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.label_key', 'en-US', 'Label translation', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.label_key', 'es-ES', 'Traducción de la etiqueta', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.label_key', 'fr-FR', 'Traduction du libellé', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.label_key', 'it-IT', 'Traduzione etichetta', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.label_key', 'pt-PT', 'Tradução da etiqueta', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.sort', 'de-DE', 'Sortierung', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.sort', 'en-GB', 'Sort', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.sort', 'en-US', 'Sort', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.sort', 'es-ES', 'Orden', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.sort', 'fr-FR', 'Tri', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.sort', 'it-IT', 'Ordine', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.fields.sort', 'pt-PT', 'Ordenação', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM py_boilerplate.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
