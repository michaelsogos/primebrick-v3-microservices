-- W3.5-C — admin MFA reset ("lost phone"): the reenroll flag on user_profiles
-- plus the operator-facing copy of the reset surface (row action + dialog).
--
-- mfa_reenroll_required: set by the admin reset chain, cleared by the next
-- successful TOTP enrollment. While up, dismiss of the enrollment enforcer
-- is refused server-side and the enforcer is mandatory regardless of the
-- org policy — the reset means the previous factor is gone or compromised.
ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS mfa_reenroll_required boolean NOT NULL DEFAULT false;

-- ─── operator copy — system.settings.users family, system.translations home ─
INSERT INTO system.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
SELECT uuidv7(), seed.key, seed.language, seed.value, now(), 'migration-w35c-admin-mfa-reset', now(), 'migration-w35c-admin-mfa-reset', 1
FROM (VALUES
  ('system.settings.users.reset_mfa', 'en-GB', 'Reset two-factor authentication'),
  ('system.settings.users.reset_mfa_title', 'en-GB', 'Reset two-factor authentication'),
  ('system.settings.users.reset_mfa_description', 'en-GB', 'This removes the user''s authenticator-app factor and signs them out everywhere immediately. Use it when the user has lost their device or can no longer access their codes. The user will be asked to set up a new factor at their next sign-in — they cannot skip this step.'),
  ('system.settings.users.reset_mfa_reason', 'en-GB', 'Reason'),
  ('system.settings.users.reset_mfa_reason_placeholder', 'en-GB', 'Why are you resetting this user''s authentication? It will be recorded in the security log.'),
  ('system.settings.users.reset_mfa_include_passkeys', 'en-GB', 'Also remove registered passkeys — recommended when the device is lost or stolen'),
  ('system.settings.users.reset_mfa_confirm', 'en-GB', 'Reset authentication'),
  ('system.settings.users.resetting', 'en-GB', 'Resetting authentication…'),
  ('system.settings.users.reset_mfa_success', 'en-GB', 'Two-factor authentication reset — the user will set up a new factor at their next sign-in.'),
  ('system.settings.users.reset_mfa_failed', 'en-GB', 'The reset could not be completed — nothing was changed. Try again.'),
  ('system.settings.users.reset_mfa', 'en-US', 'Reset two-factor authentication'),
  ('system.settings.users.reset_mfa_title', 'en-US', 'Reset two-factor authentication'),
  ('system.settings.users.reset_mfa_description', 'en-US', 'This removes the user''s authenticator-app factor and signs them out everywhere immediately. Use it when the user has lost their device or can no longer access their codes. The user will be asked to set up a new factor at their next sign-in — they cannot skip this step.'),
  ('system.settings.users.reset_mfa_reason', 'en-US', 'Reason'),
  ('system.settings.users.reset_mfa_reason_placeholder', 'en-US', 'Why are you resetting this user''s authentication? It will be recorded in the security log.'),
  ('system.settings.users.reset_mfa_include_passkeys', 'en-US', 'Also remove registered passkeys — recommended when the device is lost or stolen'),
  ('system.settings.users.reset_mfa_confirm', 'en-US', 'Reset authentication'),
  ('system.settings.users.resetting', 'en-US', 'Resetting authentication…'),
  ('system.settings.users.reset_mfa_success', 'en-US', 'Two-factor authentication reset — the user will set up a new factor at their next sign-in.'),
  ('system.settings.users.reset_mfa_failed', 'en-US', 'The reset could not be completed — nothing was changed. Try again.'),
  ('system.settings.users.reset_mfa', 'it-IT', 'Reimposta autenticazione a due fattori'),
  ('system.settings.users.reset_mfa_title', 'it-IT', 'Reimposta autenticazione a due fattori'),
  ('system.settings.users.reset_mfa_description', 'it-IT', 'Rimuove il fattore con app di autenticazione dell''utente e lo disconnette ovunque immediatamente. Usala quando l''utente ha perso il dispositivo o non può più accedere ai suoi codici. Al prossimo accesso gli verrà chiesto di configurare un nuovo fattore — non potrà saltare questo passaggio.'),
  ('system.settings.users.reset_mfa_reason', 'it-IT', 'Motivo'),
  ('system.settings.users.reset_mfa_reason_placeholder', 'it-IT', 'Perché stai reimpostando l''autenticazione di questo utente? Verrà registrato nel log di sicurezza.'),
  ('system.settings.users.reset_mfa_include_passkeys', 'it-IT', 'Rimuovi anche le passkey registrate — consigliato quando il dispositivo è perso o rubato'),
  ('system.settings.users.reset_mfa_confirm', 'it-IT', 'Reimposta autenticazione'),
  ('system.settings.users.resetting', 'it-IT', 'Reimpostazione in corso…'),
  ('system.settings.users.reset_mfa_success', 'it-IT', 'Autenticazione a due fattori reimpostata — l''utente configurerà un nuovo fattore al prossimo accesso.'),
  ('system.settings.users.reset_mfa_failed', 'it-IT', 'La reimpostazione non è riuscita — non è stato modificato nulla. Riprova.'),
  ('system.settings.users.reset_mfa', 'de-DE', 'Zwei-Faktor-Authentifizierung zurücksetzen'),
  ('system.settings.users.reset_mfa_title', 'de-DE', 'Zwei-Faktor-Authentifizierung zurücksetzen'),
  ('system.settings.users.reset_mfa_description', 'de-DE', 'Entfernt den Authenticator-App-Faktor des Benutzers und meldet ihn überall sofort ab. Verwenden Sie dies, wenn der Benutzer sein Gerät verloren hat oder keinen Zugriff mehr auf seine Codes hat. Der Benutzer wird bei der nächsten Anmeldung aufgefordert, einen neuen Faktor einzurichten — er kann diesen Schritt nicht überspringen.'),
  ('system.settings.users.reset_mfa_reason', 'de-DE', 'Grund'),
  ('system.settings.users.reset_mfa_reason_placeholder', 'de-DE', 'Warum setzen Sie die Authentifizierung dieses Benutzers zurück? Es wird im Sicherheitsprotokoll aufgezeichnet.'),
  ('system.settings.users.reset_mfa_include_passkeys', 'de-DE', 'Auch registrierte Passkeys entfernen — empfohlen bei Verlust oder Diebstahl des Geräts'),
  ('system.settings.users.reset_mfa_confirm', 'de-DE', 'Authentifizierung zurücksetzen'),
  ('system.settings.users.resetting', 'de-DE', 'Authentifizierung wird zurückgesetzt…'),
  ('system.settings.users.reset_mfa_success', 'de-DE', 'Zwei-Faktor-Authentifizierung zurückgesetzt — der Benutzer richtet bei der nächsten Anmeldung einen neuen Faktor ein.'),
  ('system.settings.users.reset_mfa_failed', 'de-DE', 'Das Zurücksetzen konnte nicht abgeschlossen werden — es wurde nichts geändert. Versuchen Sie es erneut.'),
  ('system.settings.users.reset_mfa', 'fr-FR', 'Réinitialiser l''authentification à deux facteurs'),
  ('system.settings.users.reset_mfa_title', 'fr-FR', 'Réinitialiser l''authentification à deux facteurs'),
  ('system.settings.users.reset_mfa_description', 'fr-FR', 'Supprime le facteur d''application d''authentification de l''utilisateur et le déconnecte partout immédiatement. À utiliser lorsque l''utilisateur a perdu son appareil ou n''a plus accès à ses codes. Lors de sa prochaine connexion, il devra configurer un nouveau facteur — il ne pourra pas ignorer cette étape.'),
  ('system.settings.users.reset_mfa_reason', 'fr-FR', 'Motif'),
  ('system.settings.users.reset_mfa_reason_placeholder', 'fr-FR', 'Pourquoi réinitialisez-vous l''authentification de cet utilisateur ? Ce motif sera enregistré dans le journal de sécurité.'),
  ('system.settings.users.reset_mfa_include_passkeys', 'fr-FR', 'Supprimer également les clés d''accès enregistrées — recommandé en cas de perte ou de vol de l''appareil'),
  ('system.settings.users.reset_mfa_confirm', 'fr-FR', 'Réinitialiser l''authentification'),
  ('system.settings.users.resetting', 'fr-FR', 'Réinitialisation en cours…'),
  ('system.settings.users.reset_mfa_success', 'fr-FR', 'Authentification à deux facteurs réinitialisée — l''utilisateur configurera un nouveau facteur à sa prochaine connexion.'),
  ('system.settings.users.reset_mfa_failed', 'fr-FR', 'La réinitialisation n''a pas abouti — rien n''a été modifié. Réessayez.'),
  ('system.settings.users.reset_mfa', 'es-ES', 'Restablecer autenticación de dos factores'),
  ('system.settings.users.reset_mfa_title', 'es-ES', 'Restablecer autenticación de dos factores'),
  ('system.settings.users.reset_mfa_description', 'es-ES', 'Elimina el factor de aplicación de autenticación del usuario y cierra su sesión en todas partes inmediatamente. Úselo cuando el usuario haya perdido su dispositivo o ya no pueda acceder a sus códigos. En su próximo inicio de sesión se le pedirá configurar un nuevo factor — no podrá omitir este paso.'),
  ('system.settings.users.reset_mfa_reason', 'es-ES', 'Motivo'),
  ('system.settings.users.reset_mfa_reason_placeholder', 'es-ES', '¿Por qué restablece la autenticación de este usuario? Quedará registrado en el registro de seguridad.'),
  ('system.settings.users.reset_mfa_include_passkeys', 'es-ES', 'Eliminar también las llaves de acceso registradas — recomendado si el dispositivo se perdió o fue robado'),
  ('system.settings.users.reset_mfa_confirm', 'es-ES', 'Restablecer autenticación'),
  ('system.settings.users.resetting', 'es-ES', 'Restableciendo autenticación…'),
  ('system.settings.users.reset_mfa_success', 'es-ES', 'Autenticación de dos factores restablecida — el usuario configurará un nuevo factor en su próximo inicio de sesión.'),
  ('system.settings.users.reset_mfa_failed', 'es-ES', 'No se pudo completar el restablecimiento — no se modificó nada. Inténtelo de nuevo.'),
  ('system.settings.users.reset_mfa', 'pt-PT', 'Repor autenticação de dois fatores'),
  ('system.settings.users.reset_mfa_title', 'pt-PT', 'Repor autenticação de dois fatores'),
  ('system.settings.users.reset_mfa_description', 'pt-PT', 'Remove o fator de aplicação de autenticação do utilizador e termina a sessão em todo o lado imediatamente. Use quando o utilizador tiver perdido o dispositivo ou já não conseguir aceder aos seus códigos. No próximo início de sessão ser-lhe-á pedido que configure um novo fator — não poderá ignorar este passo.'),
  ('system.settings.users.reset_mfa_reason', 'pt-PT', 'Motivo'),
  ('system.settings.users.reset_mfa_reason_placeholder', 'pt-PT', 'Porque está a repor a autenticação deste utilizador? Ficará registado no registo de segurança.'),
  ('system.settings.users.reset_mfa_include_passkeys', 'pt-PT', 'Remover também as chaves de acesso registadas — recomendado se o dispositivo foi perdido ou roubado'),
  ('system.settings.users.reset_mfa_confirm', 'pt-PT', 'Repor autenticação'),
  ('system.settings.users.resetting', 'pt-PT', 'A repor autenticação…'),
  ('system.settings.users.reset_mfa_success', 'pt-PT', 'Autenticação de dois fatores reposta — o utilizador configurará um novo fator no próximo início de sessão.'),
  ('system.settings.users.reset_mfa_failed', 'pt-PT', 'Não foi possível concluir a reposição — nada foi alterado. Tente novamente.')
) AS seed(key, language, value)
WHERE NOT EXISTS (
  SELECT 1 FROM system.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
