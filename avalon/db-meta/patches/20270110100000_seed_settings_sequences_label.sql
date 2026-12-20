-- The builtin sequences contribution label — mergeBuiltinNav mounts the dal-pg
-- sequences leaf inside the structural settings group with the conventional key
-- `<module>.settings.nav.sequences`; never seeded for avalon (the crm precedent
-- carries Sequences/Sequenze). Surfaced by spec nav-groups-enforcement A6.
INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.settings.nav.sequences', 'en-GB', 'Sequences', 'system', 'system'),
  ('avalon.settings.nav.sequences', 'it-IT', 'Sequenze', 'system', 'system')
ON CONFLICT DO NOTHING;
