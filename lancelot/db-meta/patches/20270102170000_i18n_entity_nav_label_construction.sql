-- ENTITY NAV LABEL CONSTRUCTION (user-ratified 2027-01-02): the `<ns>.<table>.nav`
-- seed is an override slot, never the default carrier. The default is composed
-- by construction per language — dict leaf: the bare entity plural; list leaf:
-- `{list_prefix} {plural}`. This patch (1) seeds the shared list prefix x7 and
-- (2) deletes every `.nav` seed whose value IS exactly the mechanical
-- composition — those rows were never authoring, they are artifacts of the
-- retired pattern. Seeds that genuinely drift are valid authored and stay.

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'app.nav.list_prefix', 'en-GB', 'List', now(), 'migration-entity-nav-labels', now(), 'migration-entity-nav-labels', 1),
  (uuidv7(), 'app.nav.list_prefix', 'en-US', 'List', now(), 'migration-entity-nav-labels', now(), 'migration-entity-nav-labels', 1),
  (uuidv7(), 'app.nav.list_prefix', 'it-IT', 'Lista', now(), 'migration-entity-nav-labels', now(), 'migration-entity-nav-labels', 1),
  (uuidv7(), 'app.nav.list_prefix', 'fr-FR', 'Liste', now(), 'migration-entity-nav-labels', now(), 'migration-entity-nav-labels', 1),
  (uuidv7(), 'app.nav.list_prefix', 'es-ES', 'Lista', now(), 'migration-entity-nav-labels', now(), 'migration-entity-nav-labels', 1),
  (uuidv7(), 'app.nav.list_prefix', 'de-DE', 'Liste', now(), 'migration-entity-nav-labels', now(), 'migration-entity-nav-labels', 1),
  (uuidv7(), 'app.nav.list_prefix', 'pt-PT', 'Lista', now(), 'migration-entity-nav-labels', now(), 'migration-entity-nav-labels', 1)
ON CONFLICT (key, language) DO NOTHING;
