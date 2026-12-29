-- P12 wave-7 — input di composizione plural: crm reason companions + avalon sequence + bedivere compliance_artifact
-- vocabolario calco dai precedenti nav/settings della stessa entita' (mai inventato)
INSERT INTO crm.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('crm.entities.customer_deleted_at_reasons.plural', 'de-DE', 'Löschgründe', 'system', 'system'),
  ('crm.entities.customer_deleted_at_reasons.plural', 'en-GB', 'Deletion reasons', 'system', 'system'),
  ('crm.entities.customer_deleted_at_reasons.plural', 'en-US', 'Deletion reasons', 'system', 'system'),
  ('crm.entities.customer_deleted_at_reasons.plural', 'es-ES', 'Motivos de eliminación', 'system', 'system'),
  ('crm.entities.customer_deleted_at_reasons.plural', 'fr-FR', 'Motifs de suppression', 'system', 'system'),
  ('crm.entities.customer_deleted_at_reasons.plural', 'it-IT', 'Motivi di eliminazione', 'system', 'system'),
  ('crm.entities.customer_deleted_at_reasons.plural', 'pt-PT', 'Motivos de eliminação', 'system', 'system'),
  ('crm.entities.customer_deleted_at_reason_graph.plural', 'de-DE', 'Regeln für Löschgründe', 'system', 'system'),
  ('crm.entities.customer_deleted_at_reason_graph.plural', 'en-GB', 'Deletion reason rules', 'system', 'system'),
  ('crm.entities.customer_deleted_at_reason_graph.plural', 'en-US', 'Deletion reason rules', 'system', 'system'),
  ('crm.entities.customer_deleted_at_reason_graph.plural', 'es-ES', 'Reglas de motivos de eliminación', 'system', 'system'),
  ('crm.entities.customer_deleted_at_reason_graph.plural', 'fr-FR', 'Règles des motifs de suppression', 'system', 'system'),
  ('crm.entities.customer_deleted_at_reason_graph.plural', 'it-IT', 'Regole dei motivi di eliminazione', 'system', 'system'),
  ('crm.entities.customer_deleted_at_reason_graph.plural', 'pt-PT', 'Regras dos motivos de eliminação', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM crm.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
