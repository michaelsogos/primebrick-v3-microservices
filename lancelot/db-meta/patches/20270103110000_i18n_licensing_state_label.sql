-- J5 licensing detail polish: the licensing section title and the state row
-- need distinct chrome labels. This is a follow-up seed patch because the
-- initial licensing translation patch is immutable once shipped.

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'app.licensing.state_label', 'en-GB', 'State', now(), 'migration-licensing-state-label', now(), 'migration-licensing-state-label', 1),
  (uuidv7(), 'app.licensing.state_label', 'en-US', 'State', now(), 'migration-licensing-state-label', now(), 'migration-licensing-state-label', 1),
  (uuidv7(), 'app.licensing.state_label', 'it-IT', 'Stato', now(), 'migration-licensing-state-label', now(), 'migration-licensing-state-label', 1),
  (uuidv7(), 'app.licensing.state_label', 'fr-FR', 'État', now(), 'migration-licensing-state-label', now(), 'migration-licensing-state-label', 1),
  (uuidv7(), 'app.licensing.state_label', 'es-ES', 'Estado', now(), 'migration-licensing-state-label', now(), 'migration-licensing-state-label', 1),
  (uuidv7(), 'app.licensing.state_label', 'de-DE', 'Status', now(), 'migration-licensing-state-label', now(), 'migration-licensing-state-label', 1),
  (uuidv7(), 'app.licensing.state_label', 'pt-PT', 'Estado', now(), 'migration-licensing-state-label', now(), 'migration-licensing-state-label', 1)
ON CONFLICT (key, language) DO UPDATE SET
  value = EXCLUDED.value,
  updated_at = now(),
  updated_by = 'migration-licensing-state-label',
  version = public.translations.version + 1;
