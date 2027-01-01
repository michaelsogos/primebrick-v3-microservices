-- PERFETTO wave — localized copy for the MFA_ALREADY_ENROLLED refusal.
-- The wire carries the stable internal_code and an English operator detail;
-- the FE maps the code onto this key so the refusal speaks the user's
-- language instead of leaking raw English into a localized UI.
-- Copy tone doctrine: what the user should do next, never wire jargon.

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'app.auth.mfa.already_enrolled', 'en-GB', 'You already have a verification method set up. To use a different one, remove the current one first.', now(), 'migration-mfa-already-enrolled-copy', now(), 'migration-mfa-already-enrolled-copy', 1),
  (uuidv7(), 'app.auth.mfa.already_enrolled', 'en-US', 'You already have a verification method set up. To use a different one, remove the current one first.', now(), 'migration-mfa-already-enrolled-copy', now(), 'migration-mfa-already-enrolled-copy', 1),
  (uuidv7(), 'app.auth.mfa.already_enrolled', 'it-IT', 'Hai già un metodo di verifica attivo. Per usarne uno diverso, rimuovi prima quello attuale.', now(), 'migration-mfa-already-enrolled-copy', now(), 'migration-mfa-already-enrolled-copy', 1),
  (uuidv7(), 'app.auth.mfa.already_enrolled', 'fr-FR', 'Une méthode de vérification est déjà active. Pour en utiliser une autre, supprimez d''abord la méthode actuelle.', now(), 'migration-mfa-already-enrolled-copy', now(), 'migration-mfa-already-enrolled-copy', 1),
  (uuidv7(), 'app.auth.mfa.already_enrolled', 'de-DE', 'Sie haben bereits eine Bestätigungsmethode eingerichtet. Um eine andere zu verwenden, entfernen Sie zuerst die aktuelle.', now(), 'migration-mfa-already-enrolled-copy', now(), 'migration-mfa-already-enrolled-copy', 1),
  (uuidv7(), 'app.auth.mfa.already_enrolled', 'es-ES', 'Ya tienes un método de verificación activo. Para usar uno diferente, elimina primero el actual.', now(), 'migration-mfa-already-enrolled-copy', now(), 'migration-mfa-already-enrolled-copy', 1),
  (uuidv7(), 'app.auth.mfa.already_enrolled', 'pt-PT', 'Já tem um método de verificação ativo. Para usar um diferente, remova primeiro o atual.', now(), 'migration-mfa-already-enrolled-copy', now(), 'migration-mfa-already-enrolled-copy', 1);
