-- Seed boilerplate.translations — the labels the launcher resolves for the
-- brick's own surfaces. Two key families, both evidenced from the machinery:
--   nav keys      `<code>.<table>.nav[.create]` — emitted by the nav derivation
--                 (golden vectors nav-derivation, arch-polyglot W3.1)
--   entity keys   `<code>.entities.<entity>.{singular|plural|fields.<col>}` —
--                 the namespace test_item_meta declares via entities_ns
-- All seven platform languages are seeded: a brick that ships labels in one
-- language only would show raw keys to every other user. Shape mirrors the
-- TS boilerplate seed (20261116910000) — the BE owns runtime writes through
-- its central translations gateway; these rows are the migration-time floor.

INSERT INTO boilerplate.translations (key, language, value, created_by, updated_by)
VALUES
  -- nav leaves — list and create (the create leaf is sidebar:false but its
  -- label still titles the create route)
  ('boilerplate.test_items.nav', 'de-DE', 'Testeinträge', 'system', 'system'),
  ('boilerplate.test_items.nav', 'en-GB', 'Test items', 'system', 'system'),
  ('boilerplate.test_items.nav', 'en-US', 'Test items', 'system', 'system'),
  ('boilerplate.test_items.nav', 'es-ES', 'Elementos de prueba', 'system', 'system'),
  ('boilerplate.test_items.nav', 'fr-FR', 'Éléments de test', 'system', 'system'),
  ('boilerplate.test_items.nav', 'it-IT', 'Elementi di test', 'system', 'system'),
  ('boilerplate.test_items.nav', 'pt-PT', 'Itens de teste', 'system', 'system'),

  ('boilerplate.test_items.nav.create', 'de-DE', 'Neuer Testeintrag', 'system', 'system'),
  ('boilerplate.test_items.nav.create', 'en-GB', 'New test item', 'system', 'system'),
  ('boilerplate.test_items.nav.create', 'en-US', 'New test item', 'system', 'system'),
  ('boilerplate.test_items.nav.create', 'es-ES', 'Nuevo elemento de prueba', 'system', 'system'),
  ('boilerplate.test_items.nav.create', 'fr-FR', 'Nouvel élément de test', 'system', 'system'),
  ('boilerplate.test_items.nav.create', 'it-IT', 'Nuovo elemento di test', 'system', 'system'),
  ('boilerplate.test_items.nav.create', 'pt-PT', 'Novo item de teste', 'system', 'system'),

  -- entity singular/plural — page titles, empty states, pickers
  ('boilerplate.entities.test_item.singular', 'de-DE', 'Testeintrag', 'system', 'system'),
  ('boilerplate.entities.test_item.singular', 'en-GB', 'Test item', 'system', 'system'),
  ('boilerplate.entities.test_item.singular', 'en-US', 'Test item', 'system', 'system'),
  ('boilerplate.entities.test_item.singular', 'es-ES', 'Elemento de prueba', 'system', 'system'),
  ('boilerplate.entities.test_item.singular', 'fr-FR', 'Élément de test', 'system', 'system'),
  ('boilerplate.entities.test_item.singular', 'it-IT', 'Elemento di test', 'system', 'system'),
  ('boilerplate.entities.test_item.singular', 'pt-PT', 'Item de teste', 'system', 'system'),

  ('boilerplate.entities.test_item.plural', 'de-DE', 'Testeinträge', 'system', 'system'),
  ('boilerplate.entities.test_item.plural', 'en-GB', 'Test items', 'system', 'system'),
  ('boilerplate.entities.test_item.plural', 'en-US', 'Test items', 'system', 'system'),
  ('boilerplate.entities.test_item.plural', 'es-ES', 'Elementos de prueba', 'system', 'system'),
  ('boilerplate.entities.test_item.plural', 'fr-FR', 'Éléments de test', 'system', 'system'),
  ('boilerplate.entities.test_item.plural', 'it-IT', 'Elementi di test', 'system', 'system'),
  ('boilerplate.entities.test_item.plural', 'pt-PT', 'Itens de teste', 'system', 'system'),

  -- field labels — the columns test_item_meta declares plus the auto-derived
  -- updated_at (audited band column, exactly like the TS boilerplate seed)
  ('boilerplate.entities.test_item.fields.name', 'de-DE', 'Name', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.name', 'en-GB', 'Name', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.name', 'en-US', 'Name', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.name', 'es-ES', 'Nombre', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.name', 'fr-FR', 'Nom', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.name', 'it-IT', 'Nome', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.name', 'pt-PT', 'Nome', 'system', 'system'),

  ('boilerplate.entities.test_item.fields.note', 'de-DE', 'Notiz', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.note', 'en-GB', 'Note', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.note', 'en-US', 'Note', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.note', 'es-ES', 'Nota', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.note', 'fr-FR', 'Note', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.note', 'it-IT', 'Nota', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.note', 'pt-PT', 'Nota', 'system', 'system'),

  ('boilerplate.entities.test_item.fields.enabled', 'de-DE', 'Aktiviert', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.enabled', 'en-GB', 'Enabled', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.enabled', 'en-US', 'Enabled', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.enabled', 'es-ES', 'Habilitado', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.enabled', 'fr-FR', 'Activé', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.enabled', 'it-IT', 'Abilitato', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.enabled', 'pt-PT', 'Ativado', 'system', 'system'),

  ('boilerplate.entities.test_item.fields.updated_at', 'de-DE', 'Aktualisiert', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.updated_at', 'en-GB', 'Updated', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.updated_at', 'en-US', 'Updated', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.updated_at', 'es-ES', 'Actualizado', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.updated_at', 'fr-FR', 'Mis à jour', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.updated_at', 'it-IT', 'Aggiornato', 'system', 'system'),
  ('boilerplate.entities.test_item.fields.updated_at', 'pt-PT', 'Atualizado', 'system', 'system')
ON CONFLICT DO NOTHING;
