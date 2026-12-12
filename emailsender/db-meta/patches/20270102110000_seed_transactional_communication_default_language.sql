-- Seed the EmailSender-owned default language for transactional communications.
-- USER_LOCKED correction 2026-12-12: language fallback for communications is
-- COMM-only. The key/name were ratified by the user as transactional-
-- communication semantics, not a generic UI or email-template language.

INSERT INTO emailsender.config_entries (
  key, value, type, type_config, label_key, description_key,
  reserved, group_key, created_at, created_by, updated_at, updated_by, version
) VALUES (
  'default_transactional_communication_language_iso',
  'en-US',
  'string',
  '{"validation":{"required":true,"rules":{"regex":{"pattern":"^(de-DE|en-GB|en-US|es-ES|fr-FR|it-IT|pt-PT)$"}}}}',
  'emailsender.settings.config.localization.transactional_communication_language.label',
  'emailsender.settings.config.localization.transactional_communication_language.description',
  true,
  NULL,
  now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1
)
ON CONFLICT (key) WHERE deleted_at IS NULL DO UPDATE SET
  value = EXCLUDED.value,
  type = EXCLUDED.type,
  type_config = EXCLUDED.type_config,
  label_key = EXCLUDED.label_key,
  description_key = EXCLUDED.description_key,
  reserved = EXCLUDED.reserved,
  updated_at = now(),
  updated_by = 'migration-transactional-language-seed',
  version = emailsender.config_entries.version + 1;

INSERT INTO emailsender.translations (key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  ('emailsender.settings.config.localization.transactional_communication_language.label', 'de-DE', 'Standardsprache für transaktionale Kommunikation', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1),
  ('emailsender.settings.config.localization.transactional_communication_language.label', 'en-GB', 'Default transactional communication language', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1),
  ('emailsender.settings.config.localization.transactional_communication_language.label', 'en-US', 'Default transactional communication language', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1),
  ('emailsender.settings.config.localization.transactional_communication_language.label', 'es-ES', 'Idioma predeterminado de las comunicaciones transaccionales', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1),
  ('emailsender.settings.config.localization.transactional_communication_language.label', 'fr-FR', 'Langue par défaut des communications transactionnelles', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1),
  ('emailsender.settings.config.localization.transactional_communication_language.label', 'it-IT', 'Lingua predefinita delle comunicazioni transazionali', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1),
  ('emailsender.settings.config.localization.transactional_communication_language.label', 'pt-PT', 'Idioma predefinido das comunicações transacionais', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1),
  ('emailsender.settings.config.localization.transactional_communication_language.description', 'de-DE', 'Sprache für transaktionale Kommunikation, wenn der Empfänger keine Sprachpräferenz hat.', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1),
  ('emailsender.settings.config.localization.transactional_communication_language.description', 'en-GB', 'Language used for transactional communications when the recipient has no language preference.', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1),
  ('emailsender.settings.config.localization.transactional_communication_language.description', 'en-US', 'Language used for transactional communications when the recipient has no language preference.', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1),
  ('emailsender.settings.config.localization.transactional_communication_language.description', 'es-ES', 'Idioma usado para las comunicaciones transaccionales cuando el destinatario no tiene preferencia de idioma.', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1),
  ('emailsender.settings.config.localization.transactional_communication_language.description', 'fr-FR', 'Langue utilisée pour les communications transactionnelles lorsque le destinataire n’a aucune préférence de langue.', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1),
  ('emailsender.settings.config.localization.transactional_communication_language.description', 'it-IT', 'Lingua usata per le comunicazioni transazionali quando il destinatario non ha una preferenza di lingua.', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1),
  ('emailsender.settings.config.localization.transactional_communication_language.description', 'pt-PT', 'Idioma usado para as comunicações transacionais quando o destinatário não tem preferência de idioma.', now(), 'migration-transactional-language-seed', now(), 'migration-transactional-language-seed', 1)
ON CONFLICT (key, language) WHERE deleted_at IS NULL DO UPDATE SET
  value = EXCLUDED.value,
  updated_at = now(),
  updated_by = 'migration-transactional-language-seed',
  version = emailsender.translations.version + 1;
