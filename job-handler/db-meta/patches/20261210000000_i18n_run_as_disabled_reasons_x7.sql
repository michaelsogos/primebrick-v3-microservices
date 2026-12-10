-- Primebrick: i18n — run_as disabled-reason hints ×7 languages.
-- The editorial prevention for impossible run_as options now carries the
-- human-language WHY (copy ratified by the user 2026-12-10): rendered as a
-- visible static line under the greyed option, never a silent grey.
-- Idempotent: NOT EXISTS guard per key+language.

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.system_disabled_reason', 'en-GB', 'The selected service requires a user''s permissions and cannot run as the system', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.system_disabled_reason' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.system_disabled_reason', 'en-US', 'The selected service requires a user''s permissions and cannot run as the system', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.system_disabled_reason' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.system_disabled_reason', 'it-IT', 'Il servizio scelto richiede i permessi di un utente e non può essere eseguito dal sistema', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.system_disabled_reason' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.system_disabled_reason', 'de-DE', 'Der gewählte Dienst erfordert die Berechtigungen eines Benutzers und kann nicht als System ausgeführt werden', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.system_disabled_reason' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.system_disabled_reason', 'fr-FR', 'Le service choisi requiert les permissions d''un utilisateur et ne peut pas être exécuté par le système', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.system_disabled_reason' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.system_disabled_reason', 'es-ES', 'El servicio seleccionado requiere los permisos de un usuario y no puede ejecutarse como el sistema', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.system_disabled_reason' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.system_disabled_reason', 'pt-PT', 'O serviço selecionado requer as permissões de um utilizador e não pode ser executado como sistema', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.system_disabled_reason' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.originator_disabled_reason', 'en-GB', 'Available only when the trigger is activated by an event', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.originator_disabled_reason' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.originator_disabled_reason', 'en-US', 'Available only when the trigger is activated by an event', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.originator_disabled_reason' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.originator_disabled_reason', 'it-IT', 'Disponibile solo quando il trigger è attivato da un evento', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.originator_disabled_reason' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.originator_disabled_reason', 'de-DE', 'Nur verfügbar, wenn der Trigger durch ein Ereignis aktiviert wird', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.originator_disabled_reason' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.originator_disabled_reason', 'fr-FR', 'Disponible uniquement lorsque le déclencheur est activé par un événement', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.originator_disabled_reason' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.originator_disabled_reason', 'es-ES', 'Disponible solo cuando el trigger se activa por un evento', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.originator_disabled_reason' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.entities.job_trigger.status.originator_disabled_reason', 'pt-PT', 'Disponível apenas quando o trigger é ativado por um evento', now(), 'migration-i18n-run-as-reasons', now(), 'migration-i18n-run-as-reasons', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.entities.job_trigger.status.originator_disabled_reason' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);

