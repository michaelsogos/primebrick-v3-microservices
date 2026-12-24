-- it-IT completion for avalon.nav.* — the object-storage lane keys were seeded
-- en-GB-only, so Italian browsers rendered RAW KEYS in the nav (user-reported
-- "nav totalmente rotta" 2026-12-20). Additive data repair, disclosed cross-lane:
-- the object-storage lane owns these products and may refine the copy.
-- Tone-of-voice rule applied: what the thing is for the user.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.nav.objects', 'it-IT', 'File', 'system', 'system'),
  ('avalon.nav.namespaces', 'it-IT', 'Spazi di archiviazione', 'system', 'system'),
  ('avalon.nav.quarantine_cases', 'it-IT', 'Quarantena', 'system', 'system'),
  ('avalon.nav.public_assets', 'it-IT', 'Risorse pubblicate', 'system', 'system'),
  ('avalon.nav.notification_rules', 'it-IT', 'Regole di notifica', 'system', 'system'),
  ('avalon.nav.s3_credentials', 'it-IT', 'Credenziali S3', 'system', 'system')
ON CONFLICT DO NOTHING;
