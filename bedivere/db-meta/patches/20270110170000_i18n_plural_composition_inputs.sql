-- P12 wave-7 — input di composizione plural: crm reason companions + avalon sequence + bedivere compliance_artifact
-- vocabolario calco dai precedenti nav/settings della stessa entita' (mai inventato)
INSERT INTO bedivere.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('bedivere.entities.compliance_artifact.plural', 'de-DE', 'Compliance-Dokumente', 'system', 'system'),
  ('bedivere.entities.compliance_artifact.plural', 'en-GB', 'Compliance documents', 'system', 'system'),
  ('bedivere.entities.compliance_artifact.plural', 'en-US', 'Compliance documents', 'system', 'system'),
  ('bedivere.entities.compliance_artifact.plural', 'es-ES', 'Documentos de conformidad', 'system', 'system'),
  ('bedivere.entities.compliance_artifact.plural', 'fr-FR', 'Documents de conformité', 'system', 'system'),
  ('bedivere.entities.compliance_artifact.plural', 'it-IT', 'Documenti di conformità', 'system', 'system'),
  ('bedivere.entities.compliance_artifact.plural', 'pt-PT', 'Documentos de conformidade', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM bedivere.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
