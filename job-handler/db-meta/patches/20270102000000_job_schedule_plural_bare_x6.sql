-- Curation: job_schedule plural bare noun in the remaining six languages,
-- completing the it-IT curation (patch 20270101230000). The "Job"
-- disambiguator is noise for the entity that IS the scheduling construct.
-- Editorial forms per language, sentence-case per locale conventions.
UPDATE job.translations SET value = 'Schedules',      updated_at = now(), updated_by = 'migration-20270102000000', version = version + 1 WHERE key = 'job.entities.job_schedule.plural' AND language = 'en-GB';
UPDATE job.translations SET value = 'Schedules',      updated_at = now(), updated_by = 'migration-20270102000000', version = version + 1 WHERE key = 'job.entities.job_schedule.plural' AND language = 'en-US';
UPDATE job.translations SET value = 'Zeitpläne',      updated_at = now(), updated_by = 'migration-20270102000000', version = version + 1 WHERE key = 'job.entities.job_schedule.plural' AND language = 'de-DE';
UPDATE job.translations SET value = 'Programaciones', updated_at = now(), updated_by = 'migration-20270102000000', version = version + 1 WHERE key = 'job.entities.job_schedule.plural' AND language = 'es-ES';
UPDATE job.translations SET value = 'Planifications', updated_at = now(), updated_by = 'migration-20270102000000', version = version + 1 WHERE key = 'job.entities.job_schedule.plural' AND language = 'fr-FR';
UPDATE job.translations SET value = 'Agendamentos',   updated_at = now(), updated_by = 'migration-20270102000000', version = version + 1 WHERE key = 'job.entities.job_schedule.plural' AND language = 'pt-PT';
