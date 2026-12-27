-- R7.2 follow-up — the visibility badge value translations. Split from
-- 20270126090000_r72_multipart_browser_upload.sql: that patch was applied by
-- the lane watch-heartbeat before these keys joined it, and a registered
-- patch is immutable by construction — new content rides a new patch, always.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.files.visibility.private', 'en-GB', 'Private', 'system', 'system'),
  ('avalon.files.visibility.private', 'it-IT', 'Privato', 'system', 'system'),
  ('avalon.files.visibility.organization', 'en-GB', 'Organization', 'system', 'system'),
  ('avalon.files.visibility.organization', 'it-IT', 'Organizzazione', 'system', 'system'),
  ('avalon.files.visibility.shared', 'en-GB', 'Shared', 'system', 'system'),
  ('avalon.files.visibility.shared', 'it-IT', 'Condiviso', 'system', 'system')
ON CONFLICT DO NOTHING;
