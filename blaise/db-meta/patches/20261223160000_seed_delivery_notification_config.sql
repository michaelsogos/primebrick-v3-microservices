-- Seed document_delivery_mode + frontend_url (arch-compliance-center-document-generation
-- T5, ratifica R.1): the delivery notification shape is DECLARED config, never
-- hardcoded behavior. document_delivery_mode default email-link is the ratified
-- default; email-attachment and fe-download are recognized future opt-ins the
-- worker refuses loudly until herald/FE support lands. frontend_url is the
-- BROWSER-plane base (the recipient opens the link on their machine) — never
-- the mesh-plane host.docker.internal shape infra endpoints use.
--
-- Translations seeded brick-scoped (herald outbound-guard precedent) — the
-- T1/T3 infra keys were never translated (latent gap ledgered); new keys
-- do not repeat the mistake.

INSERT INTO "blaise"."config_entries" ("key", "value", "type", "label_key", "description_key", "reserved", "created_by", "updated_by")
SELECT * FROM (VALUES
  ('document_delivery_mode', 'email-link', 'string', 'blaise.settings.config.delivery.mode.label', 'blaise.settings.config.delivery.mode.description', false, 'system', 'system'),
  ('frontend_url', 'http://localhost:5173', 'string', 'blaise.settings.config.delivery.frontend_url.label', 'blaise.settings.config.delivery.frontend_url.description', false, 'system', 'system')
) AS seed(key, value, type, label_key, description_key, reserved, created_by, updated_by)
WHERE NOT EXISTS (SELECT 1 FROM "blaise"."config_entries" existing WHERE existing."key" = seed.key);


-- translations ×7 canon languages (herald outbound-guard precedent)
INSERT INTO blaise.translations (key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT * FROM (VALUES
  ('blaise.settings.config.delivery.mode.label', 'de-DE', 'Zustellmodus für Dokumente', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.mode.label', 'en-GB', 'Document delivery mode', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.mode.label', 'en-US', 'Document delivery mode', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.mode.label', 'es-ES', 'Modo de entrega de documentos', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.mode.label', 'fr-FR', 'Mode de remise des documents', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.mode.label', 'it-IT', 'Modalità di consegna dei documenti', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.mode.label', 'pt-PT', 'Modo de entrega de documentos', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.mode.description', 'de-DE', 'Wie erzeugte Dokumente ihren Empfänger erreichen. Der Standard email-link sendet eine E-Mail mit einem Link zur angemeldeten Dateiseite — niemals die Datei selbst. Andere Modi sind zukünftige Optionen und noch nicht aktiv.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.mode.description', 'en-GB', 'How generated documents reach their recipient. The default email-link sends an email with a link to the signed-in files page — never the file itself. Other modes are future options and are not active yet.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.mode.description', 'en-US', 'How generated documents reach their recipient. The default email-link sends an email with a link to the signed-in files page — never the file itself. Other modes are future options and are not active yet.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.mode.description', 'es-ES', 'Cómo los documentos generados llegan a su destinatario. El modo predeterminado email-link envía un correo con un enlace a la página de archivos autenticada — nunca el archivo en sí. Los demás modos son opciones futuras y aún no están activos.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.mode.description', 'fr-FR', 'Comment les documents générés parviennent à leur destinataire. Le mode par défaut email-link envoie un e-mail avec un lien vers la page fichiers authentifiée — jamais le fichier lui-même. Les autres modes sont des options futures, pas encore actives.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.mode.description', 'it-IT', 'Come i documenti generati raggiungono il destinatario. Il default email-link invia una email con il collegamento alla pagina file autenticata — mai il file stesso. Le altre modalità sono opzioni future e non ancora attive.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.mode.description', 'pt-PT', 'Como os documentos gerados chegam ao destinatário. O modo padrão email-link envia um e-mail com uma ligação para a página de ficheiros autenticada — nunca o próprio ficheiro. Os outros modos são opções futuras e ainda não estão ativos.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.label', 'de-DE', 'Öffentliche Frontend-Adresse', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.label', 'en-GB', 'Frontend public address', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.label', 'en-US', 'Frontend public address', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.label', 'es-ES', 'Dirección pública del frontend', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.label', 'fr-FR', 'Adresse publique du frontend', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.label', 'it-IT', 'Indirizzo pubblico del frontend', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.label', 'pt-PT', 'Endereço público do frontend', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.description', 'de-DE', 'Die Basisadresse, die Benutzer in ihrem Browser öffnen. Wird für Links in Benachrichtigungs-E-Mails verwendet.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.description', 'en-GB', 'The base address users open in their browser. Used to build the links embedded in notification emails.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.description', 'en-US', 'The base address users open in their browser. Used to build the links embedded in notification emails.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.description', 'es-ES', 'La dirección base que los usuarios abren en su navegador. Se usa para construir los enlaces de los correos de notificación.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.description', 'fr-FR', 'L''adresse de base que les utilisateurs ouvrent dans leur navigateur. Utilisée pour construire les liens dans les e-mails de notification.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.description', 'it-IT', 'L''indirizzo base che gli utenti aprono nel browser. Usato per costruire i collegamenti nelle email di notifica.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1),
  ('blaise.settings.config.delivery.frontend_url.description', 'pt-PT', 'O endereço base que os utilizadores abrem no browser. Usado para construir as ligações nos e-mails de notificação.', now(), 'migration-delivery-config-i18n', now(), 'migration-delivery-config-i18n', 1)
) AS seed(key, language, value, created_at, created_by, updated_at, updated_by, version)
WHERE NOT EXISTS (SELECT 1 FROM blaise.translations existing WHERE existing."key" = seed.key AND existing.language = seed.language AND existing.deleted_at IS NULL);
