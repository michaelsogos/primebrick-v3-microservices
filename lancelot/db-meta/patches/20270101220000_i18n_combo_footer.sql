-- ComboSelect sticky footer i18n (combo-api-pagination-plan.md Part E):
-- the server-paged footer "Showing {loaded} of {total} {noun}" plus the
-- shared actors noun. Doctrine: never a phase 2 — every key is seeded for
-- all seven languages in the same patch that introduces it. Constructions
-- are gender-neutral per language because {noun} is interpolated at
-- runtime — no agreed participles.

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'app.common.showing_x_of_y', 'en-GB', 'Showing {loaded} of {total} {noun}', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1),
  (uuidv7(), 'app.common.showing_x_of_y', 'en-US', 'Showing {loaded} of {total} {noun}', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1),
  (uuidv7(), 'app.common.showing_x_of_y', 'it-IT', 'Visualizzazione di {loaded} su {total} {noun}', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1),
  (uuidv7(), 'app.common.showing_x_of_y', 'fr-FR', 'Affichage de {loaded} sur {total} {noun}', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1),
  (uuidv7(), 'app.common.showing_x_of_y', 'es-ES', 'Mostrando {loaded} de {total} {noun}', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1),
  (uuidv7(), 'app.common.showing_x_of_y', 'de-DE', '{loaded} von {total} {noun} angezeigt', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1),
  (uuidv7(), 'app.common.showing_x_of_y', 'pt-PT', 'A mostrar {loaded} de {total} {noun}', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1),
  (uuidv7(), 'app.common.actors', 'en-GB', 'actors', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1),
  (uuidv7(), 'app.common.actors', 'en-US', 'actors', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1),
  (uuidv7(), 'app.common.actors', 'it-IT', 'attori', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1),
  (uuidv7(), 'app.common.actors', 'fr-FR', 'acteurs', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1),
  (uuidv7(), 'app.common.actors', 'es-ES', 'actores', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1),
  (uuidv7(), 'app.common.actors', 'de-DE', 'Akteure', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1),
  (uuidv7(), 'app.common.actors', 'pt-PT', 'atores', now(), 'migration-combo-footer', now(), 'migration-combo-footer', 1)
ON CONFLICT (key, language) DO NOTHING;
