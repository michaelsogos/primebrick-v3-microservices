-- Seed bedivere.translations — the module display name (labelKey declared in
-- service.register, resolved against the service's OWN translations schema).
-- English is the seeded language; other locales are BE-managed at runtime.

INSERT INTO bedivere.translations (key, language, value, created_by, updated_by)
VALUES
  ('bedivere.module.name', 'en-GB', 'Security', 'system', 'system')
ON CONFLICT DO NOTHING;
