-- P11 i18n coverage completion — vault schema (ordine utente 2026-12-29
-- "tutto tradotto, non ci deve essere neanche una chiave fuori posto").

INSERT INTO vault.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('vault.nav', 'en-GB', 'Vault', 'system', 'system'),
  ('vault.nav', 'en-US', 'Vault', 'system', 'system'),
  ('vault.nav', 'it-IT', 'Vault', 'system', 'system'),
  ('vault.nav', 'de-DE', 'Vault', 'system', 'system'),
  ('vault.nav', 'fr-FR', 'Vault', 'system', 'system'),
  ('vault.nav', 'es-ES', 'Vault', 'system', 'system'),
  ('vault.nav', 'pt-PT', 'Vault', 'system', 'system'),
  ('vault.page.description', 'en-GB', 'Your zero-knowledge secret space — the server stores only ciphertext it cannot open', 'system', 'system'),
  ('vault.page.description', 'en-US', 'Your zero-knowledge secret space — the server stores only ciphertext it cannot open', 'system', 'system'),
  ('vault.page.description', 'it-IT', 'Il tuo spazio segreto a conoscenza zero — il server conserva solo dati cifrati che non può aprire', 'system', 'system'),
  ('vault.page.description', 'de-DE', 'Ihr Zero-Knowledge-Geheimraum — der Server speichert nur verschlüsselte Daten, die er nicht öffnen kann', 'system', 'system'),
  ('vault.page.description', 'fr-FR', 'Votre espace secret à divulgation nulle — le serveur ne stocke que des données chiffrées qu''il ne peut pas ouvrir', 'system', 'system'),
  ('vault.page.description', 'es-ES', 'Tu espacio secreto de conocimiento cero — el servidor solo guarda datos cifrados que no puede abrir', 'system', 'system'),
  ('vault.page.description', 'pt-PT', 'O seu espaço secreto de conhecimento zero — o servidor guarda apenas dados cifrados que não consegue abrir', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM vault.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
