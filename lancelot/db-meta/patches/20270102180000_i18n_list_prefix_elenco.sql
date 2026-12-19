-- COPY FIX (nav-virtual-groups wave-4): Italian composed list labels read
-- "Elenco …", never "Lista …". The shared prefix seed shipped in
-- 20270102170000_i18n_entity_nav_label_construction is immutable, so this
-- correction lands as a new patch. Only the Italian platform copy changes;
-- the other six languages keep their existing localized prefix values.

UPDATE public.translations
SET value = 'Elenco',
    updated_at = now(),
    updated_by = 'migration-list-prefix-elenco',
    version = version + 1
WHERE key = 'app.nav.list_prefix'
  AND language = 'it-IT'
  AND deleted_at IS NULL;
