-- P12 wave-3 — field labels esposte dal meta endpoint e mai seedate.
-- Censimento autenticato completo post-M5: sequence machinery in tutti gli schemi,
-- avalon domain (object/quarantine/scan), herald email_template, bedivere
-- compliance_artifact, GDPR anonymized_at. Precedenti riusati verbatim per
-- coerenza lessicale + authoring fresco per i domini di sicurezza/storage/email.
INSERT INTO chancellor.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('chancellor.entities.sequence.fields.revive_slot', 'de-DE', 'Erneuerungs-Slot', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_slot', 'en-GB', 'Revive slot', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_slot', 'en-US', 'Revive slot', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_slot', 'es-ES', 'Slot de renovación', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_slot', 'fr-FR', 'Slot de renouvellement', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_slot', 'it-IT', 'Slot rinnovo', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revive_slot', 'pt-PT', 'Slot de renovação', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_at', 'de-DE', 'Erneuert am', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_at', 'en-GB', 'Revived at', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_at', 'en-US', 'Revived at', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_at', 'es-ES', 'Renovado el', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_at', 'fr-FR', 'Renouvelé le', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_at', 'it-IT', 'Rinnovato il', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_at', 'pt-PT', 'Renovado em', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_by', 'de-DE', 'Erneuert von', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_by', 'en-GB', 'Revived by', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_by', 'en-US', 'Revived by', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_by', 'es-ES', 'Renovado por', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_by', 'fr-FR', 'Renouvelé par', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_by', 'it-IT', 'Rinnovato da', 'system', 'system'),
  ('chancellor.entities.sequence.fields.revived_by', 'pt-PT', 'Renovado por', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez', 'de-DE', 'Sezionale', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez', 'en-GB', 'Sezionale', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez', 'en-US', 'Sezionale', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez', 'es-ES', 'Sezionale', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez', 'fr-FR', 'Sezionale', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez', 'it-IT', 'Sezionale', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez', 'pt-PT', 'Sezionale', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez2', 'de-DE', 'Sezionale 2', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez2', 'en-GB', 'Sezionale 2', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez2', 'en-US', 'Sezionale 2', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez2', 'es-ES', 'Sezionale 2', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez2', 'fr-FR', 'Sezionale 2', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez2', 'it-IT', 'Sezionale 2', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez2', 'pt-PT', 'Sezionale 2', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez3', 'de-DE', 'Sezionale 3', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez3', 'en-GB', 'Sezionale 3', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez3', 'en-US', 'Sezionale 3', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez3', 'es-ES', 'Sezionale 3', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez3', 'fr-FR', 'Sezionale 3', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez3', 'it-IT', 'Sezionale 3', 'system', 'system'),
  ('chancellor.entities.sequence.fields.sez3', 'pt-PT', 'Sezionale 3', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM chancellor.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
