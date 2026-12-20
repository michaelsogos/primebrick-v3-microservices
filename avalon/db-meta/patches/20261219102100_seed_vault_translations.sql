-- Seed vault.translations — module nav + page copy (slice-1 scaffolding surface).
-- English is the seeded language; other locales are BE-managed at runtime.

INSERT INTO vault.translations (key, language, value, created_by, updated_by)
VALUES
  ('vault.nav', 'en-GB', 'Vault', 'system', 'system'),
  ('vault.nav', 'it-IT', 'Vault', 'system', 'system'),
  ('vault.page.description', 'en-GB', 'Your zero-knowledge secret space — the server stores only ciphertext it cannot open', 'system', 'system'),
  ('vault.page.description', 'it-IT', 'Il tuo spazio segreto zero-knowledge — il server conserva solo ciphertext che non può aprire', 'system', 'system')
ON CONFLICT DO NOTHING;
