-- USER_LOCKED language/i18n seeds (feature-user-locked-event-transactional-email).
-- default_language_iso is a GLOBAL BE/system setting: it is the fallback for
-- both UI and communications. Keeping it here avoids duplicating a
-- communication-only fallback inside EmailSender. The row is reserved so the
-- type/shape cannot be removed or re-typed, while the value remains
-- admin-editable. Config SQL seeds bypass the DAL, so the audit row is explicit.
-- Every new translation key is seeded for all seven supported languages in the
-- same patch, as required by the i18n contract.

INSERT INTO system.config_entries (uuid, key, value, type, type_config, label_key, description_key, reserved, group_key, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by)
VALUES ('9b8f7187-bdef-4337-86b5-952c0fe57cb0', 'default_language_iso', 'en-US', 'string', '{"validation":{"required":true,"rules":{"regex":{"pattern":"^(de-DE|en-GB|en-US|es-ES|fr-FR|it-IT|pt-PT)$"}}}}', 'system.settings.config.localization.default_language_iso.label', 'system.settings.config.localization.default_language_iso.description', true, 'system_settings', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1, NULL, NULL)
ON CONFLICT (key) WHERE deleted_at IS NULL DO NOTHING;

INSERT INTO system.config_entries_audit (entity_uuid, action, changed_at, changed_by, version, delta, uuid)
SELECT c.uuid, 'INSERT', c.created_at, 'migration-user-locked-language', 1, '{"key":{"new":"default_language_iso"},"type":{"new":"string"},"uuid":{"new":"9b8f7187-bdef-4337-86b5-952c0fe57cb0"},"value":{"new":"en-US"},"version":{"new":1},"reserved":{"new":true},"group_key":{"new":"system_settings"},"label_key":{"new":"system.settings.config.localization.default_language_iso.label"},"type_config":{"new":"{\"validation\":{\"required\":true,\"rules\":{\"regex\":{\"pattern\":\"^(de-DE|en-GB|en-US|es-ES|fr-FR|it-IT|pt-PT)$\"}}}}"},"description_key":{"new":"system.settings.config.localization.default_language_iso.description"}}'::jsonb, '959f2ce6-c5d0-468f-b520-0225a36e2d20'
FROM system.config_entries c
WHERE c.key = 'default_language_iso'
  AND NOT EXISTS (
    SELECT 1 FROM system.config_entries_audit a
    WHERE a.entity_uuid = c.uuid AND a.action = 'INSERT'
  );

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'app.events.user_locked.label', 'de-DE', 'Benutzer gesperrt', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'app.events.user_locked.label', 'en-GB', 'User locked', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'app.events.user_locked.label', 'en-US', 'User locked', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'app.events.user_locked.label', 'es-ES', 'Usuario bloqueado', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'app.events.user_locked.label', 'fr-FR', 'Utilisateur verrouillé', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'app.events.user_locked.label', 'it-IT', 'Utente bloccato', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'app.events.user_locked.label', 'pt-PT', 'Utilizador bloqueado', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'app.events.user_locked.desc', 'de-DE', 'Ein Benutzerkonto wurde nach wiederholten fehlgeschlagenen Anmeldeversuchen gesperrt.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'app.events.user_locked.desc', 'en-GB', 'A user account was locked after repeated failed sign-in attempts.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'app.events.user_locked.desc', 'en-US', 'A user account was locked after repeated failed sign-in attempts.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'app.events.user_locked.desc', 'es-ES', 'Una cuenta de usuario se bloqueó tras repetidos intentos de inicio de sesión fallidos.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'app.events.user_locked.desc', 'fr-FR', 'Un compte utilisateur a été verrouillé après plusieurs tentatives de connexion échouées.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'app.events.user_locked.desc', 'it-IT', 'L''account utente è stato bloccato dopo ripetuti tentativi di accesso non riusciti.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'app.events.user_locked.desc', 'pt-PT', 'Uma conta de utilizador foi bloqueada após tentativas repetidas de início de sessão falhadas.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1)
ON CONFLICT (key, language) DO UPDATE SET
  value = EXCLUDED.value,
  updated_at = now(),
  updated_by = 'migration-user-locked-language',
  version = public.translations.version + 1;

INSERT INTO system.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'system.settings.config.localization.default_language_iso.label', 'de-DE', 'Standardsprache', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'system.settings.config.localization.default_language_iso.label', 'en-GB', 'Default language', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'system.settings.config.localization.default_language_iso.label', 'en-US', 'Default language', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'system.settings.config.localization.default_language_iso.label', 'es-ES', 'Idioma predeterminado', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'system.settings.config.localization.default_language_iso.label', 'fr-FR', 'Langue par défaut', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'system.settings.config.localization.default_language_iso.label', 'it-IT', 'Lingua predefinita', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'system.settings.config.localization.default_language_iso.label', 'pt-PT', 'Idioma predefinido', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'system.settings.config.localization.default_language_iso.description', 'de-DE', 'Standardsprache, die als Fallback für die Benutzeroberfläche und Mitteilungen verwendet wird.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'system.settings.config.localization.default_language_iso.description', 'en-GB', 'Default language used as fallback for the UI and communications.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'system.settings.config.localization.default_language_iso.description', 'en-US', 'Default language used as fallback for the UI and communications.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'system.settings.config.localization.default_language_iso.description', 'es-ES', 'Idioma predeterminado usado como fallback para la interfaz y las comunicaciones.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'system.settings.config.localization.default_language_iso.description', 'fr-FR', 'Langue par défaut utilisée comme solution de repli pour l’interface et les communications.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'system.settings.config.localization.default_language_iso.description', 'it-IT', 'Lingua predefinita usata come fallback per l''interfaccia e le comunicazioni.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1),
  (uuidv7(), 'system.settings.config.localization.default_language_iso.description', 'pt-PT', 'Idioma predefinido usado como fallback para a interface e as comunicações.', now(), 'migration-user-locked-language', now(), 'migration-user-locked-language', 1)
ON CONFLICT (key, language) DO UPDATE SET
  value = EXCLUDED.value,
  updated_at = now(),
  updated_by = 'migration-user-locked-language',
  version = system.translations.version + 1;
