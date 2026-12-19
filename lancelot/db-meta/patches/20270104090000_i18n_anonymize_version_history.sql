-- ANONYMIZE VERSION-HISTORY ACTION + ERASED-FIELD TOOLTIP (field-security
-- FLE, M7.1): the CRITICAL card label — copy ratified by the user 2026-12-17
-- ("Cancellazione dati personali") — and the shield-x tooltip copy. The
-- erased state is physics, not permission: the copy says the value is gone
-- forever, never that permission is missing. All seven languages.

INSERT INTO system.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'system.entities.version_history.actions.anonymize', 'en-GB', 'Personal data erasure', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1),
  (uuidv7(), 'system.entities.version_history.actions.anonymize', 'en-US', 'Personal data erasure', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1),
  (uuidv7(), 'system.entities.version_history.actions.anonymize', 'it-IT', 'Cancellazione dati personali', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1),
  (uuidv7(), 'system.entities.version_history.actions.anonymize', 'fr-FR', 'Effacement des données personnelles', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1),
  (uuidv7(), 'system.entities.version_history.actions.anonymize', 'es-ES', 'Eliminación de datos personales', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1),
  (uuidv7(), 'system.entities.version_history.actions.anonymize', 'de-DE', 'Löschung personenbezogener Daten', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1),
  (uuidv7(), 'system.entities.version_history.actions.anonymize', 'pt-PT', 'Eliminação de dados pessoais', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1),
  (uuidv7(), 'system.entities.list.erased_field', 'en-GB', 'Erased — this value was permanently destroyed and cannot be recovered.', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1),
  (uuidv7(), 'system.entities.list.erased_field', 'en-US', 'Erased — this value was permanently destroyed and cannot be recovered.', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1),
  (uuidv7(), 'system.entities.list.erased_field', 'it-IT', 'Cancellato — questo valore è stato distrutto definitivamente e non può essere recuperato.', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1),
  (uuidv7(), 'system.entities.list.erased_field', 'fr-FR', 'Effacé — cette valeur a été définitivement détruite et ne peut pas être récupérée.', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1),
  (uuidv7(), 'system.entities.list.erased_field', 'es-ES', 'Eliminado — este valor fue destruido permanentemente y no se puede recuperar.', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1),
  (uuidv7(), 'system.entities.list.erased_field', 'de-DE', 'Gelöscht — dieser Wert wurde endgültig vernichtet und kann nicht wiederhergestellt werden.', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1),
  (uuidv7(), 'system.entities.list.erased_field', 'pt-PT', 'Apagado — este valor foi destruído permanentemente e não pode ser recuperado.', now(), 'migration-anonymize-vh', now(), 'migration-anonymize-vh', 1)
ON CONFLICT (key, language) DO NOTHING;
