-- P12 wave-2 — field labels esposte dal meta endpoint ma mai seedate.
-- Censimento statico spec M5: crm customer (FLE email/tax_code + anonymized_at),
-- avalon file.folder_path, py_boilerplate test entities. Senza queste chiavi
-- le tabelle meta-driven mostrano la chiave tecnica raw all'utente.
INSERT INTO crm.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('crm.entities.customer.fields.email', 'de-DE', 'E-Mail', 'system', 'system'),
  ('crm.entities.customer.fields.email', 'en-GB', 'Email', 'system', 'system'),
  ('crm.entities.customer.fields.email', 'en-US', 'Email', 'system', 'system'),
  ('crm.entities.customer.fields.email', 'es-ES', 'Correo electrónico', 'system', 'system'),
  ('crm.entities.customer.fields.email', 'fr-FR', 'E-mail', 'system', 'system'),
  ('crm.entities.customer.fields.email', 'it-IT', 'Email', 'system', 'system'),
  ('crm.entities.customer.fields.email', 'pt-PT', 'E-mail', 'system', 'system'),
  ('crm.entities.customer.fields.tax_code', 'de-DE', 'Steuernummer', 'system', 'system'),
  ('crm.entities.customer.fields.tax_code', 'en-GB', 'Tax code', 'system', 'system'),
  ('crm.entities.customer.fields.tax_code', 'en-US', 'Tax ID', 'system', 'system'),
  ('crm.entities.customer.fields.tax_code', 'es-ES', 'Código fiscal', 'system', 'system'),
  ('crm.entities.customer.fields.tax_code', 'fr-FR', 'Code fiscal', 'system', 'system'),
  ('crm.entities.customer.fields.tax_code', 'it-IT', 'Codice fiscale', 'system', 'system'),
  ('crm.entities.customer.fields.tax_code', 'pt-PT', 'Código fiscal', 'system', 'system'),
  ('crm.entities.customer.fields.anonymized_at', 'de-DE', 'Anonymisiert am', 'system', 'system'),
  ('crm.entities.customer.fields.anonymized_at', 'en-GB', 'Anonymised at', 'system', 'system'),
  ('crm.entities.customer.fields.anonymized_at', 'en-US', 'Anonymized at', 'system', 'system'),
  ('crm.entities.customer.fields.anonymized_at', 'es-ES', 'Anonimizado el', 'system', 'system'),
  ('crm.entities.customer.fields.anonymized_at', 'fr-FR', 'Anonymisé le', 'system', 'system'),
  ('crm.entities.customer.fields.anonymized_at', 'it-IT', 'Anonimizzato il', 'system', 'system'),
  ('crm.entities.customer.fields.anonymized_at', 'pt-PT', 'Anonimizado em', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM crm.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
