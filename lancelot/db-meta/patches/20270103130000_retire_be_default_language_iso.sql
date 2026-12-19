-- Retire the mistaken BE/system-owned default_language_iso seed.
-- USER_LOCKED correction 2026-12-12: the key is COMM-only and belongs to
-- EmailSender-owned configuration, never to BE/system. The public event
-- translations seeded by 20270103120000 stay untouched; only the config row,
-- its audit twin, and the misplaced system-localization copy are removed.
-- Rows are hard-deleted per migration doctrine — tombstones are user data,
-- never migration artifacts.

DELETE FROM system.config_entries_audit a
WHERE a.entity_uuid IN (
    SELECT c.uuid FROM system.config_entries c WHERE c.key = 'default_language_iso'
  )
  OR a.delta->'key'->>'new' = 'default_language_iso';

DELETE FROM system.config_entries
WHERE key = 'default_language_iso';

DELETE FROM system.translations
WHERE key IN (
  'system.settings.config.localization.default_language_iso.label',
  'system.settings.config.localization.default_language_iso.description'
);
