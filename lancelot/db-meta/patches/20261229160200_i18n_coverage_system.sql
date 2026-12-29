-- P11 i18n coverage completion — system schema (ordine utente 2026-12-29
-- "tutto tradotto, non ci deve essere neanche una chiave fuori posto").

INSERT INTO system.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('system.settings.security.changing_password', 'en-GB', 'Changing password...', 'system', 'system'),
  ('system.settings.security.changing_password', 'en-US', 'Changing password...', 'system', 'system'),
  ('system.settings.security.changing_password', 'it-IT', 'Modifica della password in corso...', 'system', 'system'),
  ('system.settings.security.changing_password', 'de-DE', 'Passwort wird geändert...', 'system', 'system'),
  ('system.settings.security.changing_password', 'fr-FR', 'Modification du mot de passe...', 'system', 'system'),
  ('system.settings.security.changing_password', 'es-ES', 'Cambiando la contraseña...', 'system', 'system'),
  ('system.settings.security.changing_password', 'pt-PT', 'A alterar a palavra-passe...', 'system', 'system'),
  ('system.settings.security.password_changed_error', 'en-GB', 'Failed to change password. Please try again.', 'system', 'system'),
  ('system.settings.security.password_changed_error', 'en-US', 'Failed to change password. Please try again.', 'system', 'system'),
  ('system.settings.security.password_changed_error', 'it-IT', 'Impossibile modificare la password. Riprova.', 'system', 'system'),
  ('system.settings.security.password_changed_error', 'de-DE', 'Passwort konnte nicht geändert werden. Bitte erneut versuchen.', 'system', 'system'),
  ('system.settings.security.password_changed_error', 'fr-FR', 'Impossible de modifier le mot de passe. Veuillez réessayer.', 'system', 'system'),
  ('system.settings.security.password_changed_error', 'es-ES', 'No se pudo cambiar la contraseña. Inténtalo de nuevo.', 'system', 'system'),
  ('system.settings.security.password_changed_error', 'pt-PT', 'Não foi possível alterar a palavra-passe. Tente novamente.', 'system', 'system'),
  ('system.settings.security.password_changed_success', 'en-GB', 'Password changed successfully. You will receive a notification email.', 'system', 'system'),
  ('system.settings.security.password_changed_success', 'en-US', 'Password changed successfully. You will receive a notification email.', 'system', 'system'),
  ('system.settings.security.password_changed_success', 'it-IT', 'Password modificata con successo. Riceverai una email di notifica.', 'system', 'system'),
  ('system.settings.security.password_changed_success', 'de-DE', 'Passwort erfolgreich geändert. Sie erhalten eine Benachrichtigungs-E-Mail.', 'system', 'system'),
  ('system.settings.security.password_changed_success', 'fr-FR', 'Mot de passe modifié avec succès. Vous recevrez un e-mail de notification.', 'system', 'system'),
  ('system.settings.security.password_changed_success', 'es-ES', 'Contraseña cambiada correctamente. Recibirás un correo de notificación.', 'system', 'system'),
  ('system.settings.security.password_changed_success', 'pt-PT', 'Palavra-passe alterada com sucesso. Receberá um e-mail de notificação.', 'system', 'system'),
  ('system.settings.security.passwords_do_not_match', 'en-GB', 'Passwords do not match', 'system', 'system'),
  ('system.settings.security.passwords_do_not_match', 'en-US', 'Passwords do not match', 'system', 'system'),
  ('system.settings.security.passwords_do_not_match', 'it-IT', 'Le password non coincidono', 'system', 'system'),
  ('system.settings.security.passwords_do_not_match', 'de-DE', 'Passwörter stimmen nicht überein', 'system', 'system'),
  ('system.settings.security.passwords_do_not_match', 'fr-FR', 'Les mots de passe ne correspondent pas', 'system', 'system'),
  ('system.settings.security.passwords_do_not_match', 'es-ES', 'Las contraseñas no coinciden', 'system', 'system'),
  ('system.settings.security.passwords_do_not_match', 'pt-PT', 'As palavras-passe não coincidem', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM system.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
