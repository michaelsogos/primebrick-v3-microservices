-- Primebrick: i18n — failure-budget suspension surface ×7 languages.
-- Badge census for the verbatim-recorded error codes (GAP-1 + crypto), the
-- job_schedule suspended status, and the trigger suspension columns + hints.
-- Idempotent: NOT EXISTS guard per key+language.

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_schedule.status.suspended', 'it-IT', 'Sospesa', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_schedule.status.suspended' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_schedule.status.suspended', 'en-GB', 'Suspended', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_schedule.status.suspended' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_schedule.status.suspended', 'en-US', 'Suspended', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_schedule.status.suspended' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_schedule.status.suspended', 'de-DE', 'Ausgesetzt', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_schedule.status.suspended' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_schedule.status.suspended', 'es-ES', 'Suspendida', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_schedule.status.suspended' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_schedule.status.suspended', 'fr-FR', 'Suspendue', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_schedule.status.suspended' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_schedule.status.suspended', 'pt-PT', 'Suspensa', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_schedule.status.suspended' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.auth_user_context_missing', 'it-IT', 'Contesto Utente Mancante', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.auth_user_context_missing' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.auth_user_context_missing', 'en-GB', 'Missing User Context', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.auth_user_context_missing' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.auth_user_context_missing', 'en-US', 'Missing User Context', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.auth_user_context_missing' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.auth_user_context_missing', 'de-DE', 'Fehlender Benutzerkontext', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.auth_user_context_missing' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.auth_user_context_missing', 'es-ES', 'Contexto de Usuario Ausente', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.auth_user_context_missing' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.auth_user_context_missing', 'fr-FR', 'Contexte Utilisateur Manquant', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.auth_user_context_missing' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.auth_user_context_missing', 'pt-PT', 'Contexto de Usuário Ausente', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.auth_user_context_missing' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_key_generation_unknown', 'it-IT', 'Generazione Chiave Sconosciuta', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_key_generation_unknown' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_key_generation_unknown', 'en-GB', 'Unknown Key Generation', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_key_generation_unknown' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_key_generation_unknown', 'en-US', 'Unknown Key Generation', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_key_generation_unknown' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_key_generation_unknown', 'de-DE', 'Unbekannte Schlüsselgeneration', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_key_generation_unknown' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_key_generation_unknown', 'es-ES', 'Generación de Clave Desconocida', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_key_generation_unknown' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_key_generation_unknown', 'fr-FR', 'Génération de Clé Inconnue', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_key_generation_unknown' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_key_generation_unknown', 'pt-PT', 'Geração de Chave Desconhecida', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_key_generation_unknown' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_plaintext_rejected', 'it-IT', 'Testo in Chiaro Rifiutato', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_plaintext_rejected' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_plaintext_rejected', 'en-GB', 'Plaintext Rejected', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_plaintext_rejected' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_plaintext_rejected', 'en-US', 'Plaintext Rejected', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_plaintext_rejected' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_plaintext_rejected', 'de-DE', 'Klartext Abgelehnt', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_plaintext_rejected' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_plaintext_rejected', 'es-ES', 'Texto Plano Rechazado', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_plaintext_rejected' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_plaintext_rejected', 'fr-FR', 'Texte en Clair Rejeté', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_plaintext_rejected' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_plaintext_rejected', 'pt-PT', 'Texto Simples Rejeitado', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_plaintext_rejected' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_integrity_violation', 'it-IT', 'Violazione di Integrità', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_integrity_violation' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_integrity_violation', 'en-GB', 'Integrity Violation', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_integrity_violation' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_integrity_violation', 'en-US', 'Integrity Violation', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_integrity_violation' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_integrity_violation', 'de-DE', 'Integritätsverletzung', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_integrity_violation' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_integrity_violation', 'es-ES', 'Violación de Integridad', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_integrity_violation' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_integrity_violation', 'fr-FR', 'Violation d''Intégrité', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_integrity_violation' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_integrity_violation', 'pt-PT', 'Violação de Integridade', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_integrity_violation' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_decrypt_failed', 'it-IT', 'Decifratura Fallita', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_decrypt_failed' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_decrypt_failed', 'en-GB', 'Decrypt Failed', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_decrypt_failed' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_decrypt_failed', 'en-US', 'Decrypt Failed', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_decrypt_failed' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_decrypt_failed', 'de-DE', 'Entschlüsselung Fehlgeschlagen', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_decrypt_failed' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_decrypt_failed', 'es-ES', 'Descifrado Fallido', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_decrypt_failed' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_decrypt_failed', 'fr-FR', 'Échec du Déchiffrement', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_decrypt_failed' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_run.status.message_decrypt_failed', 'pt-PT', 'Falha na Desencriptação', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_run.status.message_decrypt_failed' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_at', 'it-IT', 'Sospeso il', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_at' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_at', 'en-GB', 'Suspended at', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_at' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_at', 'en-US', 'Suspended at', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_at' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_at', 'de-DE', 'Ausgesetzt am', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_at' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_at', 'es-ES', 'Suspendido el', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_at' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_at', 'fr-FR', 'Suspendu le', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_at' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_at', 'pt-PT', 'Suspenso em', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_at' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_reason', 'it-IT', 'Motivo sospensione', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_reason' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_reason', 'en-GB', 'Suspension reason', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_reason' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_reason', 'en-US', 'Suspension reason', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_reason' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_reason', 'de-DE', 'Grund der Aussetzung', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_reason' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_reason', 'es-ES', 'Motivo de suspensión', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_reason' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_reason', 'fr-FR', 'Raison de suspension', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_reason' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.fields.suspended_reason', 'pt-PT', 'Motivo da suspensão', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.fields.suspended_reason' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at_title', 'it-IT', 'Sospensione automatica', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at_title' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at_title', 'en-GB', 'Automatic suspension', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at_title' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at_title', 'en-US', 'Automatic suspension', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at_title' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at_title', 'de-DE', 'Automatische Aussetzung', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at_title' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at_title', 'es-ES', 'Suspensión automática', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at_title' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at_title', 'fr-FR', 'Suspension automatique', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at_title' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at_title', 'pt-PT', 'Suspensão automática', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at_title' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at', 'it-IT', 'Il sistema ha fermato questo job dopo errori ripetuti. Non verrà più eseguito finché la causa non viene risolta e il job riabilitato.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at', 'en-GB', 'The system stopped this job after repeated failures. It will not run again until the cause is fixed and the job is re-enabled.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at', 'en-US', 'The system stopped this job after repeated failures. It will not run again until the cause is fixed and the job is re-enabled.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at', 'de-DE', 'Das System hat diesen Job nach wiederholten Fehlern gestoppt. Er läuft erst wieder, wenn die Ursache behoben und der Job wieder aktiviert ist.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at', 'es-ES', 'El sistema detuvo este trabajo tras errores repetidos. No se ejecutará de nuevo hasta que se resuelva la causa y el trabajo se reactive.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at', 'fr-FR', 'Le système a arrêté ce job après des échecs répétés. Il ne s''exécutera plus tant que la cause n''est pas corrigée et le job réactivé.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_at', 'pt-PT', 'O sistema parou este trabalho após falhas repetidas. Não será executado novamente até que a causa seja resolvida e o trabalho reativado.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_at' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason_title', 'it-IT', 'Motivo della sospensione', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason_title' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason_title', 'en-GB', 'Suspension reason', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason_title' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason_title', 'en-US', 'Suspension reason', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason_title' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason_title', 'de-DE', 'Grund der Aussetzung', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason_title' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason_title', 'es-ES', 'Motivo de la suspensión', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason_title' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason_title', 'fr-FR', 'Raison de la suspension', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason_title' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason_title', 'pt-PT', 'Motivo da suspensão', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason_title' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason', 'it-IT', 'Perché il sistema ha sospeso il job. La prima parte è la categoria del fallimento e decide come il job può essere riabilitato.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason', 'en-GB', 'Why the system suspended the job. The first part is the failure category, which decides how the job can be re-enabled.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason', 'en-US', 'Why the system suspended the job. The first part is the failure category, which decides how the job can be re-enabled.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason', 'de-DE', 'Warum das System den Job ausgesetzt hat. Der erste Teil ist die Fehlerkategorie und bestimmt, wie der Job wieder aktiviert werden kann.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason', 'es-ES', 'Por qué el sistema suspendió el trabajo. La primera parte es la categoría del fallo y decide cómo puede reactivarse.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason', 'fr-FR', 'Pourquoi le système a suspendu le job. La première partie est la catégorie d''échec, qui décide comment le job peut être réactivé.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.hints.suspended_reason', 'pt-PT', 'Por que o sistema suspendeu o trabalho. A primeira parte é a categoria da falha, que decide como o trabalho pode ser reativado.', now(), 'migration-i18n-suspension-surface', now(), 'migration-i18n-suspension-surface', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.hints.suspended_reason' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);
