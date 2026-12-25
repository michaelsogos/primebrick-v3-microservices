-- Primebrick: i18n for the `lancelot.security_detection` callable — the
-- census label/description shown when the auth-events security sweep
-- system job appears in the callables surface. The callable mounts via
-- mountSecurityDetectionJob() in src/index.ts; its label keys ride the
-- translations table, whose owning namespace for the public schema is
-- `app.*` (the translationKeyNs rule — same precedent as
-- partition_maintenance).

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'app.callable.security_detection.label', 'en-GB', 'Security sweep on sign-in events', now(), 'migration-security-detection', now(), 'migration-security-detection', 1),
  (uuidv7(), 'app.callable.security_detection.label', 'en-US', 'Security sweep on sign-in events', now(), 'migration-security-detection', now(), 'migration-security-detection', 1),
  (uuidv7(), 'app.callable.security_detection.label', 'it-IT', 'Scansione di sicurezza degli accessi', now(), 'migration-security-detection', now(), 'migration-security-detection', 1),
  (uuidv7(), 'app.callable.security_detection.label', 'de-DE', 'Sicherheitsprüfung der Anmeldeereignisse', now(), 'migration-security-detection', now(), 'migration-security-detection', 1),
  (uuidv7(), 'app.callable.security_detection.label', 'es-ES', 'Análisis de seguridad de los accesos', now(), 'migration-security-detection', now(), 'migration-security-detection', 1),
  (uuidv7(), 'app.callable.security_detection.label', 'fr-FR', 'Analyse de sécurité des connexions', now(), 'migration-security-detection', now(), 'migration-security-detection', 1),
  (uuidv7(), 'app.callable.security_detection.label', 'pt-PT', 'Verificação de segurança dos acessos', now(), 'migration-security-detection', now(), 'migration-security-detection', 1),

  (uuidv7(), 'app.callable.security_detection.desc', 'en-GB', 'Scans recent failed sign-ins and raises a security alarm when one network address attacks many accounts (credential spraying) or one account is attacked from many network addresses (distributed bruteforce). Never blocks sign-in attempts. Takes no parameters.', now(), 'migration-security-detection', now(), 'migration-security-detection', 1),
  (uuidv7(), 'app.callable.security_detection.desc', 'en-US', 'Scans recent failed sign-ins and raises a security alarm when one network address attacks many accounts (credential spraying) or one account is attacked from many network addresses (distributed bruteforce). Never blocks sign-in attempts. Takes no parameters.', now(), 'migration-security-detection', now(), 'migration-security-detection', 1),
  (uuidv7(), 'app.callable.security_detection.desc', 'it-IT', 'Analizza gli accessi falliti recenti e genera un allarme di sicurezza quando un indirizzo di rete attacca molti account (credential spraying) o un account è attaccato da molti indirizzi di rete (bruteforce distribuito). Non blocca mai i tentativi di accesso. Non richiede parametri.', now(), 'migration-security-detection', now(), 'migration-security-detection', 1),
  (uuidv7(), 'app.callable.security_detection.desc', 'de-DE', 'Untersucht fehlgeschlagene Anmeldungen und löst einen Sicherheitsalarm aus, wenn eine Netzwerkadresse viele Konten angreift (Credential Spraying) oder ein Konto von vielen Netzwerkadressen angegriffen wird (verteilte Bruteforce). Blockiert niemals Anmeldeversuche. Erfordert keine Parameter.', now(), 'migration-security-detection', now(), 'migration-security-detection', 1),
  (uuidv7(), 'app.callable.security_detection.desc', 'es-ES', 'Analiza los accesos fallidos recientes y genera una alarma de seguridad cuando una dirección de red ataca muchas cuentas (credential spraying) o una cuenta es atacada desde muchas direcciones de red (fuerza bruta distribuida). Nunca bloquea los intentos de acceso. No requiere parámetros.', now(), 'migration-security-detection', now(), 'migration-security-detection', 1),
  (uuidv7(), 'app.callable.security_detection.desc', 'fr-FR', 'Analyse les connexions échouées récentes et déclenche une alarme de sécurité lorsqu''une adresse réseau attaque plusieurs comptes (credential spraying) ou qu''un compte est attaqué depuis plusieurs adresses réseau (bruteforce distribué). Ne bloque jamais les tentatives de connexion. Ne prend aucun paramètre.', now(), 'migration-security-detection', now(), 'migration-security-detection', 1),
  (uuidv7(), 'app.callable.security_detection.desc', 'pt-PT', 'Analisa os acessos falhados recentes e gera um alarme de segurança quando um endereço de rede ataca muitas contas (credential spraying) ou uma conta é atacada a partir de muitos endereços de rede (bruteforce distribuído). Nunca bloqueia tentativas de acesso. Não requer parâmetros.', now(), 'migration-security-detection', now(), 'migration-security-detection', 1);
