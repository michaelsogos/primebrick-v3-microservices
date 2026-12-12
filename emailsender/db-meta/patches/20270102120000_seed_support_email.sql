-- Seed the EmailSender-owned support contact used by transactional footers.
-- D-C1 ratified semantics: the config row is only the default render value;
-- a caller-provided support_email variable always wins at dispatch time.

INSERT INTO emailsender.config_entries (
  key, value, type, type_config, label_key, description_key,
  reserved, group_key, created_at, created_by, updated_at, updated_by, version
) VALUES (
  'support_email',
  'about@primebrick.dev',
  'string',
  '{"validation":{"required":true,"rules":{"email":{"error_label_key":"app.common.validation.invalid_email"}}}}',
  'emailsender.settings.config.communication.support_email.label',
  'emailsender.settings.config.communication.support_email.description',
  true,
  NULL,
  now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1
)
ON CONFLICT (key) WHERE deleted_at IS NULL DO UPDATE SET
  value = EXCLUDED.value,
  type = EXCLUDED.type,
  type_config = EXCLUDED.type_config,
  label_key = EXCLUDED.label_key,
  description_key = EXCLUDED.description_key,
  reserved = EXCLUDED.reserved,
  updated_at = now(),
  updated_by = 'migration-support-email-seed',
  version = emailsender.config_entries.version + 1;

INSERT INTO emailsender.translations (key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  ('emailsender.settings.config.communication.support_email.label', 'de-DE', 'Support-E-Mail-Adresse', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1),
  ('emailsender.settings.config.communication.support_email.label', 'en-GB', 'Support email address', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1),
  ('emailsender.settings.config.communication.support_email.label', 'en-US', 'Support email address', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1),
  ('emailsender.settings.config.communication.support_email.label', 'es-ES', 'Dirección de correo de soporte', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1),
  ('emailsender.settings.config.communication.support_email.label', 'fr-FR', 'Adresse e-mail du support', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1),
  ('emailsender.settings.config.communication.support_email.label', 'it-IT', 'Indirizzo email del supporto', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1),
  ('emailsender.settings.config.communication.support_email.label', 'pt-PT', 'Endereço de email do suporte', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1),
  ('emailsender.settings.config.communication.support_email.description', 'de-DE', 'E-Mail-Adresse, die Empfänger kontaktieren können, wenn sie Hilfe zu einer transaktionalen Nachricht benötigen.', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1),
  ('emailsender.settings.config.communication.support_email.description', 'en-GB', 'Email address recipients can contact when they need help with a transactional message.', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1),
  ('emailsender.settings.config.communication.support_email.description', 'en-US', 'Email address recipients can contact when they need help with a transactional message.', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1),
  ('emailsender.settings.config.communication.support_email.description', 'es-ES', 'Dirección de correo que los destinatarios pueden contactar cuando necesiten ayuda con un mensaje transaccional.', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1),
  ('emailsender.settings.config.communication.support_email.description', 'fr-FR', 'Adresse e-mail que les destinataires peuvent contacter lorsqu’ils ont besoin d’aide au sujet d’un message transactionnel.', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1),
  ('emailsender.settings.config.communication.support_email.description', 'it-IT', 'Indirizzo email che i destinatari possono contattare quando hanno bisogno di aiuto per un messaggio transazionale.', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1),
  ('emailsender.settings.config.communication.support_email.description', 'pt-PT', 'Endereço de email que os destinatários podem contactar quando precisam de ajuda com uma mensagem transacional.', now(), 'migration-support-email-seed', now(), 'migration-support-email-seed', 1)
ON CONFLICT (key, language) WHERE deleted_at IS NULL DO UPDATE SET
  value = EXCLUDED.value,
  updated_at = now(),
  updated_by = 'migration-support-email-seed',
  version = emailsender.translations.version + 1;
