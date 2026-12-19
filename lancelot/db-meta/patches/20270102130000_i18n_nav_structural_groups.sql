-- STRUCTURAL NAV GROUP LABELS (nav-virtual-groups wave-3): the recursive nav
-- contract materializes shared structural groups whose labels are
-- platform-owned, never service-authored — the enumerators bucket and the
-- operational-area fallback are emitted by the sdk derivation for every
-- module; global_settings is the BE-owned reserved projection root. Without
-- these keys the launcher renders raw keys instead of labels. Doctrine:
-- never a phase 2 — all seven languages in one patch.

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'app.nav.enumerators', 'en-GB', 'Enumerators', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.enumerators', 'en-US', 'Enumerators', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.enumerators', 'it-IT', 'Enumeratori', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.enumerators', 'fr-FR', 'Énumérateurs', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.enumerators', 'es-ES', 'Enumeradores', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.enumerators', 'de-DE', 'Aufzählungen', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.enumerators', 'pt-PT', 'Enumeradores', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.groups.operational_area', 'en-GB', 'Operations', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.groups.operational_area', 'en-US', 'Operations', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.groups.operational_area', 'it-IT', 'Operazioni', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.groups.operational_area', 'fr-FR', 'Opérations', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.groups.operational_area', 'es-ES', 'Operaciones', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.groups.operational_area', 'de-DE', 'Vorgänge', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.groups.operational_area', 'pt-PT', 'Operações', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.global_settings', 'en-GB', 'Global settings', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.global_settings', 'en-US', 'Global settings', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.global_settings', 'it-IT', 'Impostazioni globali', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.global_settings', 'fr-FR', 'Paramètres globaux', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.global_settings', 'es-ES', 'Configuración global', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.global_settings', 'de-DE', 'Globale Einstellungen', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1),
  (uuidv7(), 'app.nav.global_settings', 'pt-PT', 'Configurações globais', now(), 'migration-nav-virtual-groups', now(), 'migration-nav-virtual-groups', 1)
ON CONFLICT (key, language) DO NOTHING;
