-- Primebrick: `app.nav.roots.avalon` — the shell breadcrumb/launcher resolve
-- module roots through `app.nav.roots.<module>` (AppPageBreadcrumb.svelte:38,
-- SidebarAppLauncher.svelte:408) and only crm/system were ever seeded: the
-- avalon root rendered the raw key on every files page (measured live
-- 2026-12-28 — the only raw key on the explorer surface). Value mirrors the
-- module's own declared name (`avalon.module.name` = "Avalon" in every
-- language, same proper-name pattern as CRM) — zero copy invention.

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'app.nav.roots.avalon', 'en-GB', 'Avalon', now(), 'migration-nav-roots-avalon', now(), 'migration-nav-roots-avalon', 1),
  (uuidv7(), 'app.nav.roots.avalon', 'en-US', 'Avalon', now(), 'migration-nav-roots-avalon', now(), 'migration-nav-roots-avalon', 1),
  (uuidv7(), 'app.nav.roots.avalon', 'it-IT', 'Avalon', now(), 'migration-nav-roots-avalon', now(), 'migration-nav-roots-avalon', 1),
  (uuidv7(), 'app.nav.roots.avalon', 'de-DE', 'Avalon', now(), 'migration-nav-roots-avalon', now(), 'migration-nav-roots-avalon', 1),
  (uuidv7(), 'app.nav.roots.avalon', 'es-ES', 'Avalon', now(), 'migration-nav-roots-avalon', now(), 'migration-nav-roots-avalon', 1),
  (uuidv7(), 'app.nav.roots.avalon', 'fr-FR', 'Avalon', now(), 'migration-nav-roots-avalon', now(), 'migration-nav-roots-avalon', 1),
  (uuidv7(), 'app.nav.roots.avalon', 'pt-PT', 'Avalon', now(), 'migration-nav-roots-avalon', now(), 'migration-nav-roots-avalon', 1);
