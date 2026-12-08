-- Primebrick: i18n — resume-trigger action label x7 languages.
-- The trigger-level manual resume surface (ratified 2026-12-08: suspension
-- lives on the trigger, so the resume lives on the trigger). Idempotent.

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.jobs.actions.resume_trigger', 'it-IT', 'Riprendi trigger', now(), 'migration-i18n-resume-trigger-action', now(), 'migration-i18n-resume-trigger-action', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.jobs.actions.resume_trigger' AND j.language = 'it-IT' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.jobs.actions.resume_trigger', 'en-GB', 'Resume trigger', now(), 'migration-i18n-resume-trigger-action', now(), 'migration-i18n-resume-trigger-action', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.jobs.actions.resume_trigger' AND j.language = 'en-GB' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.jobs.actions.resume_trigger', 'en-US', 'Resume trigger', now(), 'migration-i18n-resume-trigger-action', now(), 'migration-i18n-resume-trigger-action', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.jobs.actions.resume_trigger' AND j.language = 'en-US' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.jobs.actions.resume_trigger', 'de-DE', 'Trigger fortsetzen', now(), 'migration-i18n-resume-trigger-action', now(), 'migration-i18n-resume-trigger-action', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.jobs.actions.resume_trigger' AND j.language = 'de-DE' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.jobs.actions.resume_trigger', 'es-ES', 'Reanudar activador', now(), 'migration-i18n-resume-trigger-action', now(), 'migration-i18n-resume-trigger-action', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.jobs.actions.resume_trigger' AND j.language = 'es-ES' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.jobs.actions.resume_trigger', 'fr-FR', 'Reprendre le déclencheur', now(), 'migration-i18n-resume-trigger-action', now(), 'migration-i18n-resume-trigger-action', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.jobs.actions.resume_trigger' AND j.language = 'fr-FR' AND j.deleted_at IS NULL);

INSERT INTO job.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), 'job.jobs.actions.resume_trigger', 'pt-PT', 'Retomar acionador', now(), 'migration-i18n-resume-trigger-action', now(), 'migration-i18n-resume-trigger-action', 1
 WHERE NOT EXISTS (SELECT 1 FROM job.translations j WHERE j.key = 'job.jobs.actions.resume_trigger' AND j.language = 'pt-PT' AND j.deleted_at IS NULL);
