-- P12 wave-7 — input di composizione plural: crm reason companions + avalon sequence + bedivere compliance_artifact
-- vocabolario calco dai precedenti nav/settings della stessa entita' (mai inventato)
INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('avalon.entities.sequence.plural', 'de-DE', 'Nummernkreise', 'system', 'system'),
  ('avalon.entities.sequence.plural', 'en-GB', 'Sequences', 'system', 'system'),
  ('avalon.entities.sequence.plural', 'en-US', 'Sequences', 'system', 'system'),
  ('avalon.entities.sequence.plural', 'es-ES', 'Numeraciones', 'system', 'system'),
  ('avalon.entities.sequence.plural', 'fr-FR', 'Numérotations', 'system', 'system'),
  ('avalon.entities.sequence.plural', 'it-IT', 'Sequenze', 'system', 'system'),
  ('avalon.entities.sequence.plural', 'pt-PT', 'Numerações', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM avalon.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
