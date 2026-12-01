-- Curation: the formal entity plural for job_schedule in it-IT is
-- "Pianificazioni" — user-curated to match the nav chrome for this entity
-- (nav keys and entity plurals may diverge by design; here they coincide).
-- it-IT only: other languages keep their disambiguated forms unless curated.
UPDATE job.translations
SET value = 'Pianificazioni',
    updated_at = now(),
    updated_by = 'migration-20270101230000',
    version = version + 1
WHERE key = 'job.entities.job_schedule.plural'
  AND language = 'it-IT';
