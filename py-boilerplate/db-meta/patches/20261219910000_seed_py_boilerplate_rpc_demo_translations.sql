-- Seed py_boilerplate.translations — the rpc-demo custom-page labels (W3.3).
-- Two key families, both evidenced from the machinery they serve:
--   nav leaf key   `py_boilerplate.nav.rpc_demo` — carried by the nav declaration
--                  leaf/route (avalon canon: `avalon.nav.vault_personal`)
--   page keys      `py_boilerplate.rpc_demo.<slot>` — the hand-authored chunk
--                  fe/boilerplate-pages.js resolves them through ctx.i18n.t
-- All seven platform languages are seeded: the custom page is a teaching
-- example of platform citizenship — a page showing raw keys in six languages
-- out of seven would teach the opposite.

INSERT INTO py_boilerplate.translations (key, language, value, created_by, updated_by)
VALUES
  -- nav leaf — the launcher sidebar entry for the custom page
  ('py_boilerplate.nav.rpc_demo', 'de-DE', 'RPC-Demo', 'system', 'system'),
  ('py_boilerplate.nav.rpc_demo', 'en-GB', 'RPC demo', 'system', 'system'),
  ('py_boilerplate.nav.rpc_demo', 'en-US', 'RPC demo', 'system', 'system'),
  ('py_boilerplate.nav.rpc_demo', 'es-ES', 'Demo RPC', 'system', 'system'),
  ('py_boilerplate.nav.rpc_demo', 'fr-FR', 'Démo RPC', 'system', 'system'),
  ('py_boilerplate.nav.rpc_demo', 'it-IT', 'Demo RPC', 'system', 'system'),
  ('py_boilerplate.nav.rpc_demo', 'pt-PT', 'Demonstração RPC', 'system', 'system'),

  -- page title
  ('py_boilerplate.rpc_demo.title', 'de-DE', 'RPC-Demo — benutzerdefinierte Modulseite', 'system', 'system'),
  ('py_boilerplate.rpc_demo.title', 'en-GB', 'RPC demo — custom module page', 'system', 'system'),
  ('py_boilerplate.rpc_demo.title', 'en-US', 'RPC demo — custom module page', 'system', 'system'),
  ('py_boilerplate.rpc_demo.title', 'es-ES', 'Demo RPC — página personalizada del módulo', 'system', 'system'),
  ('py_boilerplate.rpc_demo.title', 'fr-FR', 'Démo RPC — page personnalisée du module', 'system', 'system'),
  ('py_boilerplate.rpc_demo.title', 'it-IT', 'Demo RPC — pagina personalizzata del modulo', 'system', 'system'),
  ('py_boilerplate.rpc_demo.title', 'pt-PT', 'Demonstração RPC — página personalizada do módulo', 'system', 'system'),

  -- server-info section
  ('py_boilerplate.rpc_demo.server_info', 'de-DE', 'Serverinformationen', 'system', 'system'),
  ('py_boilerplate.rpc_demo.server_info', 'en-GB', 'Server info', 'system', 'system'),
  ('py_boilerplate.rpc_demo.server_info', 'en-US', 'Server info', 'system', 'system'),
  ('py_boilerplate.rpc_demo.server_info', 'es-ES', 'Información del servidor', 'system', 'system'),
  ('py_boilerplate.rpc_demo.server_info', 'fr-FR', 'Informations serveur', 'system', 'system'),
  ('py_boilerplate.rpc_demo.server_info', 'it-IT', 'Informazioni sul server', 'system', 'system'),
  ('py_boilerplate.rpc_demo.server_info', 'pt-PT', 'Informações do servidor', 'system', 'system'),

  -- stats section
  ('py_boilerplate.rpc_demo.stats', 'de-DE', 'Elementstatistiken', 'system', 'system'),
  ('py_boilerplate.rpc_demo.stats', 'en-GB', 'Item statistics', 'system', 'system'),
  ('py_boilerplate.rpc_demo.stats', 'en-US', 'Item statistics', 'system', 'system'),
  ('py_boilerplate.rpc_demo.stats', 'es-ES', 'Estadísticas de elementos', 'system', 'system'),
  ('py_boilerplate.rpc_demo.stats', 'fr-FR', 'Statistiques des éléments', 'system', 'system'),
  ('py_boilerplate.rpc_demo.stats', 'it-IT', 'Statistiche degli elementi', 'system', 'system'),
  ('py_boilerplate.rpc_demo.stats', 'pt-PT', 'Estatísticas de itens', 'system', 'system'),

  -- guarded-error section
  ('py_boilerplate.rpc_demo.guarded_error', 'de-DE', 'Abgeschirmter Fehler', 'system', 'system'),
  ('py_boilerplate.rpc_demo.guarded_error', 'en-GB', 'Guarded error', 'system', 'system'),
  ('py_boilerplate.rpc_demo.guarded_error', 'en-US', 'Guarded error', 'system', 'system'),
  ('py_boilerplate.rpc_demo.guarded_error', 'es-ES', 'Error protegido', 'system', 'system'),
  ('py_boilerplate.rpc_demo.guarded_error', 'fr-FR', 'Erreur contrôlée', 'system', 'system'),
  ('py_boilerplate.rpc_demo.guarded_error', 'it-IT', 'Errore protetto', 'system', 'system'),
  ('py_boilerplate.rpc_demo.guarded_error', 'pt-PT', 'Erro protegido', 'system', 'system'),

  -- invoke button (server-info + stats sections)
  ('py_boilerplate.rpc_demo.invoke', 'de-DE', 'Aufrufen', 'system', 'system'),
  ('py_boilerplate.rpc_demo.invoke', 'en-GB', 'Invoke', 'system', 'system'),
  ('py_boilerplate.rpc_demo.invoke', 'en-US', 'Invoke', 'system', 'system'),
  ('py_boilerplate.rpc_demo.invoke', 'es-ES', 'Invocar', 'system', 'system'),
  ('py_boilerplate.rpc_demo.invoke', 'fr-FR', 'Invoquer', 'system', 'system'),
  ('py_boilerplate.rpc_demo.invoke', 'it-IT', 'Invoca', 'system', 'system'),
  ('py_boilerplate.rpc_demo.invoke', 'pt-PT', 'Invocar', 'system', 'system'),

  -- trigger button (guarded-error section)
  ('py_boilerplate.rpc_demo.trigger', 'de-DE', 'Ablehnung auslösen', 'system', 'system'),
  ('py_boilerplate.rpc_demo.trigger', 'en-GB', 'Trigger the refusal', 'system', 'system'),
  ('py_boilerplate.rpc_demo.trigger', 'en-US', 'Trigger the refusal', 'system', 'system'),
  ('py_boilerplate.rpc_demo.trigger', 'es-ES', 'Provocar el rechazo', 'system', 'system'),
  ('py_boilerplate.rpc_demo.trigger', 'fr-FR', 'Déclencher le refus', 'system', 'system'),
  ('py_boilerplate.rpc_demo.trigger', 'it-IT', 'Scatena il rifiuto', 'system', 'system'),
  ('py_boilerplate.rpc_demo.trigger', 'pt-PT', 'Disparar a recusa', 'system', 'system')
ON CONFLICT DO NOTHING;
