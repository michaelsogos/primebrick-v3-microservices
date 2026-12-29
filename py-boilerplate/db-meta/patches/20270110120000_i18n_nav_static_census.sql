-- P12 — censimento statico chiavi nav: create labels + input composizione singular/plural entita test.
-- La prova del 9 utente 2026-12-29 ha mostrato chiavi raw nel sidebar. Lezioni:
-- le chiavi .nav delle rotte entita' (kind list/dict) sono COMPOSTE per costruzione
-- (gate enrollment REDUNDANT_NAV_SEED — mai seedarle); il debito vero era: gruppi/
-- settings senza composizione + input di composizione mancanti (entities.sequence).
-- Spec di gate: scripts/p11-translation-integrity.test.mjs misura M5.

INSERT INTO py_boilerplate.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('py_boilerplate.test_customers.nav.create', 'de-DE', 'Neuer Testkunde', 'system', 'system'),
  ('py_boilerplate.test_customers.nav.create', 'en-GB', 'New test customer', 'system', 'system'),
  ('py_boilerplate.test_customers.nav.create', 'en-US', 'New test customer', 'system', 'system'),
  ('py_boilerplate.test_customers.nav.create', 'es-ES', 'Nuevo cliente de prueba', 'system', 'system'),
  ('py_boilerplate.test_customers.nav.create', 'fr-FR', 'Nouveau client de test', 'system', 'system'),
  ('py_boilerplate.test_customers.nav.create', 'it-IT', 'Nuovo cliente di test', 'system', 'system'),
  ('py_boilerplate.test_customers.nav.create', 'pt-PT', 'Novo cliente de teste', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reasons.nav.create', 'de-DE', 'Neuer Test-Löschgrund', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reasons.nav.create', 'en-GB', 'New test deletion reason', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reasons.nav.create', 'en-US', 'New test deletion reason', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reasons.nav.create', 'es-ES', 'Nuevo motivo de borrado de prueba', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reasons.nav.create', 'fr-FR', 'Nouveau motif de suppression de test', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reasons.nav.create', 'it-IT', 'Nuovo motivo di cancellazione di test', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reasons.nav.create', 'pt-PT', 'Novo motivo de eliminação de teste', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reason_graphs.nav.create', 'de-DE', 'Neuer Test-Löschgrund-Graph', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reason_graphs.nav.create', 'en-GB', 'New test deletion reason graph', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reason_graphs.nav.create', 'en-US', 'New test deletion reason graph', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reason_graphs.nav.create', 'es-ES', 'Nuevo grafo de motivos de borrado de prueba', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reason_graphs.nav.create', 'fr-FR', 'Nouveau graphe de motifs de suppression de test', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reason_graphs.nav.create', 'it-IT', 'Nuovo grafo dei motivi di cancellazione di test', 'system', 'system'),
  ('py_boilerplate.test_items_deleted_at_reason_graphs.nav.create', 'pt-PT', 'Novo grafo de motivos de eliminação de teste', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.singular', 'pt-PT', 'Cliente de teste', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.singular', 'en-GB', 'Test customer', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.singular', 'en-US', 'Test customer', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.singular', 'it-IT', 'Cliente di test', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.singular', 'fr-FR', 'Client de test', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.singular', 'es-ES', 'Cliente de prueba', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.singular', 'de-DE', 'Testkunde', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.plural', 'pt-PT', 'Clientes de teste', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.plural', 'en-GB', 'Test customers', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.plural', 'en-US', 'Test customers', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.plural', 'it-IT', 'Clienti di test', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.plural', 'fr-FR', 'Clients de test', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.plural', 'es-ES', 'Clientes de prueba', 'system', 'system'),
  ('py_boilerplate.entities.test_customer.plural', 'de-DE', 'Testkunden', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.singular', 'fr-FR', 'Motif de suppression de test', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.singular', 'en-US', 'Test deletion reason', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.singular', 'it-IT', 'Motivo di cancellazione di test', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.singular', 'en-GB', 'Test deletion reason', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.singular', 'pt-PT', 'Motivo de eliminação de teste', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.singular', 'de-DE', 'Test-Löschgrund', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.singular', 'es-ES', 'Motivo de borrado de prueba', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.plural', 'de-DE', 'Test-Löschgründe', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.plural', 'es-ES', 'Motivos de borrado de prueba', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.plural', 'en-GB', 'Test deletion reasons', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.plural', 'fr-FR', 'Motifs de suppression de test', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.plural', 'en-US', 'Test deletion reasons', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.plural', 'it-IT', 'Motivi di cancellazione di test', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reasons.plural', 'pt-PT', 'Motivos de eliminação de teste', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.singular', 'pt-PT', 'Grafo de motivos de eliminação de teste', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.singular', 'en-GB', 'Test deletion reason graph', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.singular', 'fr-FR', 'Graphe de motifs de suppression de test', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.singular', 'en-US', 'Test deletion reason graph', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.singular', 'it-IT', 'Grafo dei motivi di cancellazione di test', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.singular', 'es-ES', 'Grafo de motivos de borrado de prueba', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.singular', 'de-DE', 'Test-Löschgrund-Graph', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.plural', 'de-DE', 'Test-Löschgrund-Graphen', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.plural', 'es-ES', 'Grafos de motivos de borrado de prueba', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.plural', 'en-US', 'Test deletion reason graphs', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.plural', 'it-IT', 'Grafi dei motivi di cancellazione di test', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.plural', 'fr-FR', 'Graphes de motifs de suppression de test', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.plural', 'en-GB', 'Test deletion reason graphs', 'system', 'system'),
  ('py_boilerplate.entities.test_item_deleted_at_reason_graph.plural', 'pt-PT', 'Grafos de motivos de eliminação de teste', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM py_boilerplate.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
