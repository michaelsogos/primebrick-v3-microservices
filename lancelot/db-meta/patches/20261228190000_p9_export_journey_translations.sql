-- P9 export journey (ratifiche utente 2026-12-28) — the async export dialog
-- copy: the "export started" toast and the dynamic delivery disclaimer the
-- user reads BEFORE confirming (driven by document_delivery_mode). Copy
-- tone doctrine: what happens for the user, never implementation jargon.
-- All 7 supported languages.

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'app.common.export_started', 'en-GB', 'Export started — you can follow it in your requests page.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_started', 'en-US', 'Export started — you can follow it in your requests page.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_started', 'it-IT', 'Esportazione avviata — puoi seguirla nella pagina delle tue richieste.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_started', 'fr-FR', 'Export démarré — vous pouvez le suivre dans votre page de demandes.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_started', 'de-DE', 'Export gestartet — Sie können ihn in Ihrer Anforderungsseite verfolgen.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_started', 'es-ES', 'Exportación iniciada — puede seguirla en su página de solicitudes.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_started', 'pt-PT', 'Exportação iniciada — pode acompanhá-la na sua página de pedidos.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),

  (uuidv7(), 'app.common.export_delivery_email_link', 'en-GB', 'You will receive an email with a secure link to your file — nothing downloads to this browser.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_email_link', 'en-US', 'You will receive an email with a secure link to your file — nothing downloads to this browser.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_email_link', 'it-IT', 'Riceverai un''email con un link sicuro al tuo file — non viene scaricato nulla in questo browser.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_email_link', 'fr-FR', 'Vous recevrez un e-mail avec un lien sécurisé vers votre fichier — rien ne se télécharge dans ce navigateur.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_email_link', 'de-DE', 'Sie erhalten eine E-Mail mit einem sicheren Link zu Ihrer Datei — in diesem Browser wird nichts heruntergeladen.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_email_link', 'es-ES', 'Recibirá un correo electrónico con un enlace seguro a su archivo — nada se descarga en este navegador.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_email_link', 'pt-PT', 'Receberá um e-mail com um link seguro para o seu ficheiro — nada é descarregado neste navegador.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),

  (uuidv7(), 'app.common.export_delivery_email_attachment', 'en-GB', 'You will receive the file as an email attachment — nothing downloads to this browser.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_email_attachment', 'en-US', 'You will receive the file as an email attachment — nothing downloads to this browser.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_email_attachment', 'it-IT', 'Riceverai il file come allegato email — non viene scaricato nulla in questo browser.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_email_attachment', 'fr-FR', 'Vous recevrez le fichier en pièce jointe — rien ne se télécharge dans ce navigateur.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_email_attachment', 'de-DE', 'Sie erhalten die Datei als E-Mail-Anhang — in diesem Browser wird nichts heruntergeladen.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_email_attachment', 'es-ES', 'Recibirá el archivo como adjunto de correo electrónico — nada se descarga en este navegador.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_email_attachment', 'pt-PT', 'Receberá o ficheiro como anexo de e-mail — nada é descarregado neste navegador.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),

  (uuidv7(), 'app.common.export_delivery_fe_download', 'en-GB', 'The download starts by itself as soon as the file is ready — if it takes long, you can follow it in your requests page.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_fe_download', 'en-US', 'The download starts by itself as soon as the file is ready — if it takes long, you can follow it in your requests page.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_fe_download', 'it-IT', 'Il download parte da solo appena il file è pronto — se ci mette molto, puoi seguirlo nella pagina delle tue richieste.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_fe_download', 'fr-FR', 'Le téléchargement démarre tout seul dès que le fichier est prêt — s''il prend du temps, vous pouvez le suivre dans votre page de demandes.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_fe_download', 'de-DE', 'Der Download startet von selbst, sobald die Datei bereit ist — wenn es lange dauert, können Sie ihn in Ihrer Anforderungsseite verfolgen.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_fe_download', 'es-ES', 'La descarga comienza por sí sola en cuanto el archivo esté listo — si tarda mucho, puede seguirla en su página de solicitudes.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1),
  (uuidv7(), 'app.common.export_delivery_fe_download', 'pt-PT', 'A descarga começa sozinha assim que o ficheiro estiver pronto — se demorar muito, pode acompanhá-la na sua página de pedidos.', now(), 'migration-p9-export-journey', now(), 'migration-p9-export-journey', 1)
ON CONFLICT DO NOTHING;
