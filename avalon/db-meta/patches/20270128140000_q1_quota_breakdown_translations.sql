-- Q1 quota breakdown (user verbatim ratification 2026-12-28): the explorer
-- quota becomes the canonical StorageBreakdownBar — the legend needs the
-- two honest segment labels the server already measures: live_bytes (the
-- files as they are today) and history_bytes (the old versions retention
-- keeps alive). Copy per the tone-of-voice rule: what the thing IS for the
-- user, never wire names.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.files.quota.seg_current', 'en-GB', 'Current files', 'system', 'system'),
  ('avalon.files.quota.seg_current', 'it-IT', 'File correnti', 'system', 'system'),
  ('avalon.files.quota.seg_history', 'en-GB', 'Version history', 'system', 'system'),
  ('avalon.files.quota.seg_history', 'it-IT', 'Cronologia versioni', 'system', 'system')
ON CONFLICT DO NOTHING;
