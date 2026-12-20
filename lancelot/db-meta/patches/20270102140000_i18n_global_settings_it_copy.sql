-- COPY FIX (nav-virtual-groups wave-4): the parent nav contract ratifies the
-- Italian structural platform-settings label as exactly "Impostazioni Globali".
-- The original x7 seed carried sentence-case "Impostazioni globali"; shipped
-- patches are immutable, so this correction lands as a new patch.

UPDATE public.translations
SET value = 'Impostazioni Globali',
    updated_at = now(),
    updated_by = 'migration-nav-virtual-groups',
    version = version + 1
WHERE key = 'app.nav.global_settings'
  AND language = 'it-IT';
