-- P12 wave-3 — field labels esposte dal meta endpoint e mai seedate.
-- Censimento autenticato completo post-M5: sequence machinery in tutti gli schemi,
-- avalon domain (object/quarantine/scan), herald email_template, bedivere
-- compliance_artifact, GDPR anonymized_at. Precedenti riusati verbatim per
-- coerenza lessicale + authoring fresco per i domini di sicurezza/storage/email.
INSERT INTO crm.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('crm.entities.customer_consent.fields.anonymized_at', 'de-DE', 'Anonymisiert am', 'system', 'system'),
  ('crm.entities.customer_consent.fields.anonymized_at', 'en-GB', 'Anonymised at', 'system', 'system'),
  ('crm.entities.customer_consent.fields.anonymized_at', 'en-US', 'Anonymized at', 'system', 'system'),
  ('crm.entities.customer_consent.fields.anonymized_at', 'es-ES', 'Anonimizado el', 'system', 'system'),
  ('crm.entities.customer_consent.fields.anonymized_at', 'fr-FR', 'Anonymisé le', 'system', 'system'),
  ('crm.entities.customer_consent.fields.anonymized_at', 'it-IT', 'Anonimizzato il', 'system', 'system'),
  ('crm.entities.customer_consent.fields.anonymized_at', 'pt-PT', 'Anonimizado em', 'system', 'system'),
  ('crm.entities.customer_contact.fields.anonymized_at', 'de-DE', 'Anonymisiert am', 'system', 'system'),
  ('crm.entities.customer_contact.fields.anonymized_at', 'en-GB', 'Anonymised at', 'system', 'system'),
  ('crm.entities.customer_contact.fields.anonymized_at', 'en-US', 'Anonymized at', 'system', 'system'),
  ('crm.entities.customer_contact.fields.anonymized_at', 'es-ES', 'Anonimizado el', 'system', 'system'),
  ('crm.entities.customer_contact.fields.anonymized_at', 'fr-FR', 'Anonymisé le', 'system', 'system'),
  ('crm.entities.customer_contact.fields.anonymized_at', 'it-IT', 'Anonimizzato il', 'system', 'system'),
  ('crm.entities.customer_contact.fields.anonymized_at', 'pt-PT', 'Anonimizado em', 'system', 'system'),
  ('crm.entities.local_address.fields.anonymized_at', 'de-DE', 'Anonymisiert am', 'system', 'system'),
  ('crm.entities.local_address.fields.anonymized_at', 'en-GB', 'Anonymised at', 'system', 'system'),
  ('crm.entities.local_address.fields.anonymized_at', 'en-US', 'Anonymized at', 'system', 'system'),
  ('crm.entities.local_address.fields.anonymized_at', 'es-ES', 'Anonimizado el', 'system', 'system'),
  ('crm.entities.local_address.fields.anonymized_at', 'fr-FR', 'Anonymisé le', 'system', 'system'),
  ('crm.entities.local_address.fields.anonymized_at', 'it-IT', 'Anonimizzato il', 'system', 'system'),
  ('crm.entities.local_address.fields.anonymized_at', 'pt-PT', 'Anonimizado em', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM crm.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
