-- ANONYMIZE CTA + CONFIRM COPY (field-security FLE, M7.1): the oblio action
-- label and the mandatory confirm-gate question. Copy doctrine: what the
-- operation does for the operator, never the mechanism — the irreversibility
-- is stated in plain language. All seven languages in one patch.

INSERT INTO crm.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT v.uuid, v.key, v.language, v.value, v.created_at, v.created_by, v.updated_at, v.updated_by, v.version
FROM (VALUES
  (uuidv7(), 'crm.customers.actions.anonymize', 'en-GB', 'Erase personal data', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1),
  (uuidv7(), 'crm.customers.actions.anonymize', 'en-US', 'Erase personal data', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1),
  (uuidv7(), 'crm.customers.actions.anonymize', 'it-IT', 'Cancella dati personali', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1),
  (uuidv7(), 'crm.customers.actions.anonymize', 'fr-FR', 'Effacer les données personnelles', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1),
  (uuidv7(), 'crm.customers.actions.anonymize', 'es-ES', 'Eliminar datos personales', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1),
  (uuidv7(), 'crm.customers.actions.anonymize', 'de-DE', 'Personenbezogene Daten löschen', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1),
  (uuidv7(), 'crm.customers.actions.anonymize', 'pt-PT', 'Apagar dados pessoais', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1),
  (uuidv7(), 'crm.customers.actions.anonymize_confirm', 'en-GB', 'Erase this customer''s personal data? Email, tax code and all contact details will be permanently destroyed — no one will ever be able to recover them.', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1),
  (uuidv7(), 'crm.customers.actions.anonymize_confirm', 'en-US', 'Erase this customer''s personal data? Email, tax code and all contact details will be permanently destroyed — no one will ever be able to recover them.', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1),
  (uuidv7(), 'crm.customers.actions.anonymize_confirm', 'it-IT', 'Cancellare i dati personali di questo cliente? Email, codice fiscale e tutti i recapiti saranno distrutti definitivamente — nessuno potrà mai recuperarli.', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1),
  (uuidv7(), 'crm.customers.actions.anonymize_confirm', 'fr-FR', 'Effacer les données personnelles de ce client ? L''e-mail, le code fiscal et toutes les coordonnées seront définitivement détruits — personne ne pourra jamais les récupérer.', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1),
  (uuidv7(), 'crm.customers.actions.anonymize_confirm', 'es-ES', '¿Eliminar los datos personales de este cliente? El correo electrónico, el código fiscal y todos los datos de contacto serán destruidos permanentemente — nadie podrá recuperarlos jamás.', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1),
  (uuidv7(), 'crm.customers.actions.anonymize_confirm', 'de-DE', 'Personenbezogene Daten dieses Kunden löschen? E-Mail, Steuernummer und alle Kontaktdaten werden endgültig vernichtet — niemand kann sie jemals wiederherstellen.', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1),
  (uuidv7(), 'crm.customers.actions.anonymize_confirm', 'pt-PT', 'Apagar os dados pessoais deste cliente? O e-mail, o número fiscal e todos os contactos serão destruídos permanentemente — ninguém poderá recuperá-los.', now(), 'migration-anonymize-cta', now(), 'migration-anonymize-cta', 1)
) AS v(uuid, key, language, value, created_at, created_by, updated_at, updated_by, version);
