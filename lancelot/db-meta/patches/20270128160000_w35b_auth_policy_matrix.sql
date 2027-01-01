-- W3.5-B — auth policy matrix migration.
-- The binary legacy keys (enable_mfa / enable_webauthn / passkey_required)
-- are replaced by two three-level policy rows (mfa_policy / passkey_policy)
-- in the canonical badge inline-enum machinery (password_policy precedent).
-- Semantics (user-ratified verbatim): required = the user must HAVE the
-- method — the login itself stays free-choice among the methods owned.
--
-- Derivation from the operational truth of the legacy rows:
--   mfa:      enable_mfa=true → optional · false/absent → off
--   passkey:  enable_webauthn false/absent → off (physical truth wins:
--             the method is unusable — even if passkey_required was true)
--             passkey_required=true → required
--             otherwise → optional
-- Legacy rows die in the same migration — never two overlapping systems.
-- The audit trail for the legacy rows SURVIVES: it is honest operational
-- history of legitimate configuration, not user-data tombstones.
--
-- v2 (failed→fixed retry): first attempt failed loud on the translation-key
-- grammar enforcement (app.* seeds wrongly targeted system.translations) —
-- the enforcement measured working as designed. app.* copy now seeds
-- public.translations per the namespace boundary; config-entry inserts
-- carry their audit twins via data-modifying CTEs.

-- ─── 1. mfa_policy row + audit twin ─────────────────────────────────────────
WITH ins AS (
  INSERT INTO system.config_entries
    (uuid, key, value, type, type_config, label_key, description_key, reserved, group_key,
     created_at, created_by, updated_at, updated_by, version)
  SELECT
    uuidv7(),
    'mfa_policy',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM system.config_entries
        WHERE key = 'enable_mfa' AND value = 'true' AND deleted_at IS NULL
      ) THEN 'optional'
      ELSE 'off'
    END,
    'badge',
    '{"values":{"off":{"label_key":"system.settings.config.auth.mfa_policy.off"},"optional":{"label_key":"system.settings.config.auth.mfa_policy.optional"},"required":{"label_key":"system.settings.config.auth.mfa_policy.required"}}}'::jsonb,
    'system.settings.config.auth.mfa_policy.label',
    'system.settings.config.auth.mfa_policy.description',
    true,
    'security_parameters',
    now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1
  WHERE NOT EXISTS (
    SELECT 1 FROM system.config_entries WHERE key = 'mfa_policy' AND deleted_at IS NULL
  )
  RETURNING uuid, key, value, type, label_key, description_key, group_key
)
INSERT INTO system.config_entries_audit (entity_uuid, action, changed_at, changed_by, version, delta, uuid)
SELECT
  ins.uuid,
  'INSERT',
  now(),
  'migration-w35b-auth-policy-matrix',
  1,
  jsonb_build_object(
    'key', jsonb_build_object('new', ins.key),
    'type', jsonb_build_object('new', ins.type),
    'uuid', jsonb_build_object('new', ins.uuid::text),
    'value', jsonb_build_object('new', ins.value),
    'version', jsonb_build_object('new', 1),
    'reserved', jsonb_build_object('new', true),
    'group_key', jsonb_build_object('new', ins.group_key),
    'label_key', jsonb_build_object('new', ins.label_key),
    'description_key', jsonb_build_object('new', ins.description_key)
  ),
  uuidv7()
FROM ins;

-- ─── 2. passkey_policy row + audit twin ─────────────────────────────────────
WITH ins AS (
  INSERT INTO system.config_entries
    (uuid, key, value, type, type_config, label_key, description_key, reserved, group_key,
     created_at, created_by, updated_at, updated_by, version)
  SELECT
    uuidv7(),
    'passkey_policy',
    CASE
      WHEN NOT EXISTS (
        SELECT 1 FROM system.config_entries
        WHERE key = 'enable_webauthn' AND value = 'true' AND deleted_at IS NULL
      ) THEN 'off'
      WHEN EXISTS (
        SELECT 1 FROM system.config_entries
        WHERE key = 'passkey_required' AND value = 'true' AND deleted_at IS NULL
      ) THEN 'required'
      ELSE 'optional'
    END,
    'badge',
    '{"values":{"off":{"label_key":"system.settings.config.auth.passkey_policy.off"},"optional":{"label_key":"system.settings.config.auth.passkey_policy.optional"},"required":{"label_key":"system.settings.config.auth.passkey_policy.required"}}}'::jsonb,
    'system.settings.config.auth.passkey_policy.label',
    'system.settings.config.auth.passkey_policy.description',
    true,
    'security_parameters',
    now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1
  WHERE NOT EXISTS (
    SELECT 1 FROM system.config_entries WHERE key = 'passkey_policy' AND deleted_at IS NULL
  )
  RETURNING uuid, key, value, type, label_key, description_key, group_key
)
INSERT INTO system.config_entries_audit (entity_uuid, action, changed_at, changed_by, version, delta, uuid)
SELECT
  ins.uuid,
  'INSERT',
  now(),
  'migration-w35b-auth-policy-matrix',
  1,
  jsonb_build_object(
    'key', jsonb_build_object('new', ins.key),
    'type', jsonb_build_object('new', ins.type),
    'uuid', jsonb_build_object('new', ins.uuid::text),
    'value', jsonb_build_object('new', ins.value),
    'version', jsonb_build_object('new', 1),
    'reserved', jsonb_build_object('new', true),
    'group_key', jsonb_build_object('new', ins.group_key),
    'label_key', jsonb_build_object('new', ins.label_key),
    'description_key', jsonb_build_object('new', ins.description_key)
  ),
  uuidv7()
FROM ins;

-- ─── 3. legacy rows death — hard delete, forward-only migration ─────────────
DELETE FROM system.config_entries
WHERE key IN ('enable_mfa', 'enable_webauthn', 'passkey_required');

-- their labels die with them — never dangling translation rows
DELETE FROM system.translations
WHERE key IN (
  'system.settings.config.auth.enable_mfa.label',
  'system.settings.config.auth.enable_mfa.description',
  'system.settings.config.auth.enable_webauthn.label',
  'system.settings.config.auth.enable_webauthn.description',
  'system.settings.config.auth.passkey_required.label',
  'system.settings.config.auth.passkey_required.description'
);

-- ─── 4. i18n labels — copy tone doctrine: what it does for the user ─────────
INSERT INTO system.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'system.settings.config.auth.mfa_policy.label', 'en-GB', 'Two-factor authentication', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.description', 'en-GB', 'Controls whether users can or must set up a second verification step with an authenticator app, in addition to their password.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.off', 'en-GB', 'Disabled', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.optional', 'en-GB', 'Optional', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.required', 'en-GB', 'Required', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.label', 'en-GB', 'Passkeys', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.description', 'en-GB', 'Controls whether users can or must register a passkey (fingerprint, face recognition or security key) to sign in.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.off', 'en-GB', 'Disabled', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.optional', 'en-GB', 'Optional', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.required', 'en-GB', 'Required', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.label', 'en-US', 'Two-factor authentication', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.description', 'en-US', 'Controls whether users can or must set up a second verification step with an authenticator app, in addition to their password.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.off', 'en-US', 'Disabled', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.optional', 'en-US', 'Optional', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.required', 'en-US', 'Required', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.label', 'en-US', 'Passkeys', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.description', 'en-US', 'Controls whether users can or must register a passkey (fingerprint, face recognition or security key) to sign in.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.off', 'en-US', 'Disabled', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.optional', 'en-US', 'Optional', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.required', 'en-US', 'Required', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.label', 'it-IT', 'Autenticazione a due fattori', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.description', 'it-IT', 'Controlla se gli utenti possono o devono configurare un secondo passaggio di verifica con un''app di autenticazione, oltre alla password.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.off', 'it-IT', 'Disattivata', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.optional', 'it-IT', 'Facoltativa', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.required', 'it-IT', 'Obbligatoria', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.label', 'it-IT', 'Passkey', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.description', 'it-IT', 'Controlla se gli utenti possono o devono registrare una passkey (impronta digitale, riconoscimento del volto o chiave di sicurezza) per accedere.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.off', 'it-IT', 'Disattivate', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.optional', 'it-IT', 'Facoltative', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.required', 'it-IT', 'Obbligatorie', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.label', 'fr-FR', 'Authentification à deux facteurs', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.description', 'fr-FR', 'Détermine si les utilisateurs peuvent ou doivent configurer une seconde étape de vérification avec une application d''authentification, en plus de leur mot de passe.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.off', 'fr-FR', 'Désactivée', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.optional', 'fr-FR', 'Facultative', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.required', 'fr-FR', 'Obligatoire', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.label', 'fr-FR', 'Clés d''accès (passkeys)', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.description', 'fr-FR', 'Détermine si les utilisateurs peuvent ou doivent enregistrer une clé d''accès (empreinte digitale, reconnaissance faciale ou clé de sécurité) pour se connecter.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.off', 'fr-FR', 'Désactivées', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.optional', 'fr-FR', 'Facultatives', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.required', 'fr-FR', 'Obligatoires', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.label', 'de-DE', 'Zwei-Faktor-Authentifizierung', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.description', 'de-DE', 'Legt fest, ob Benutzer einen zweiten Verifizierungsschritt mit einer Authenticator-App zusätzlich zu ihrem Passwort einrichten können oder müssen.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.off', 'de-DE', 'Deaktiviert', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.optional', 'de-DE', 'Optional', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.required', 'de-DE', 'Erforderlich', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.label', 'de-DE', 'Passkeys', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.description', 'de-DE', 'Legt fest, ob Benutzer einen Passkey (Fingerabdruck, Gesichtserkennung oder Sicherheitsschlüssel) zur Anmeldung registrieren können oder müssen.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.off', 'de-DE', 'Deaktiviert', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.optional', 'de-DE', 'Optional', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.required', 'de-DE', 'Erforderlich', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.label', 'es-ES', 'Autenticación de dos factores', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.description', 'es-ES', 'Controla si los usuarios pueden o deben configurar un segundo paso de verificación con una aplicación de autenticación, además de su contraseña.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.off', 'es-ES', 'Desactivada', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.optional', 'es-ES', 'Opcional', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.required', 'es-ES', 'Obligatoria', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.label', 'es-ES', 'Llaves de acceso (passkeys)', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.description', 'es-ES', 'Controla si los usuarios pueden o deben registrar una llave de acceso (huella digital, reconocimiento facial o llave de seguridad) para iniciar sesión.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.off', 'es-ES', 'Desactivadas', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.optional', 'es-ES', 'Opcionales', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.required', 'es-ES', 'Obligatorias', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.label', 'pt-PT', 'Autenticação de dois fatores', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.description', 'pt-PT', 'Controla se os utilizadores podem ou devem configurar um segundo passo de verificação com uma aplicação de autenticação, além da palavra-passe.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.off', 'pt-PT', 'Desativada', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.optional', 'pt-PT', 'Opcional', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.mfa_policy.required', 'pt-PT', 'Obrigatória', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.label', 'pt-PT', 'Chaves de acesso (passkeys)', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.description', 'pt-PT', 'Controla se os utilizadores podem ou devem registar uma chave de acesso (impressão digital, reconhecimento facial ou chave de segurança) para iniciar sessão.', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.off', 'pt-PT', 'Desativadas', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.optional', 'pt-PT', 'Opcionais', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1),
  (uuidv7(), 'system.settings.config.auth.passkey_policy.required', 'pt-PT', 'Obrigatórias', now(), 'migration-w35b-auth-policy-matrix', now(), 'migration-w35b-auth-policy-matrix', 1);

-- ─── 5. dismiss-refusal copy — the enforcer refusal speaks the user's language.
-- app.* keys live in public.translations (the FE wire table) — NEVER in
-- system.translations, whose grammar is enforced at migration time.
INSERT INTO public.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('app.auth.auth_method_enforcer.dismiss_refused', 'de-DE', 'Dieser Schritt kann derzeit nicht übersprungen werden.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_mfa', 'de-DE', 'Die Zwei-Faktor-Authentifizierung ist auf diesem Server obligatorisch — richten Sie sie ein, um fortzufahren.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_passkey', 'de-DE', 'Passkeys sind auf diesem Server obligatorisch — registrieren Sie einen, um fortzufahren.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused', 'en-GB', 'This step cannot be skipped right now.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_mfa', 'en-GB', 'Two-factor authentication is mandatory on this server — you need to set it up before continuing.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_passkey', 'en-GB', 'Passkeys are mandatory on this server — you need to register one before continuing.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused', 'en-US', 'This step cannot be skipped right now.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_mfa', 'en-US', 'Two-factor authentication is mandatory on this server — you need to set it up before continuing.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_passkey', 'en-US', 'Passkeys are mandatory on this server — you need to register one before continuing.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused', 'es-ES', 'Este paso no se puede omitir por ahora.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_mfa', 'es-ES', 'La autenticación de dos factores es obligatoria en este servidor — configúrela para continuar.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_passkey', 'es-ES', 'Las llaves de acceso son obligatorias en este servidor — registre una para continuar.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused', 'fr-FR', 'Cette étape ne peut pas être ignorée pour le moment.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_mfa', 'fr-FR', 'L''authentification à deux facteurs est obligatoire sur ce serveur — configurez-la pour continuer.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_passkey', 'fr-FR', 'Les clés d''accès sont obligatoires sur ce serveur — enregistrez-en une pour continuer.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused', 'it-IT', 'Questo passaggio non può essere saltato al momento.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_mfa', 'it-IT', 'L''autenticazione a due fattori è obbligatoria su questo server — devi configurarla prima di continuare.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_passkey', 'it-IT', 'Le passkey sono obbligatorie su questo server — devi registrarne una prima di continuare.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused', 'pt-PT', 'Este passo não pode ser ignorado de momento.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_mfa', 'pt-PT', 'A autenticação de dois fatores é obrigatória neste servidor — configure-a para continuar.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix'),
  ('app.auth.auth_method_enforcer.dismiss_refused_passkey', 'pt-PT', 'As chaves de acesso são obrigatórias neste servidor — registe uma para continuar.', 'migration-w35b-auth-policy-matrix', 'migration-w35b-auth-policy-matrix')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM public.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
