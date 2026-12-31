-- E3a (user verbatim 2026-12-28): the personal space product rename —
-- "I miei file" → "Spazio personale" everywhere. Single-key cascade by
-- construction (census §26 of the drivex plan: nav leaf, route/page title,
-- breadcrumb, tree root and header ALL consume avalon.nav.files_personal —
-- zero hardcoded occurrences in any schema or source).
-- en-GB counterpart: "Personal space".

UPDATE avalon.translations
SET value = 'Spazio personale', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.nav.files_personal' AND language = 'it-IT';

UPDATE avalon.translations
SET value = 'Personal space', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.nav.files_personal' AND language = 'en-GB';
