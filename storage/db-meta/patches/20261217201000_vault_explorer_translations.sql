-- Primebrick: vault M10 V3 — vault explorer UX translations (arch-vault-kms).
--
-- The vault explorer dict page (storage nav, user-ratified placement 2026-12-17)
-- serves these keys: nav leaf, entity names, the write-form title and the
-- browse/write field labels. Copy doctrine: explanatory, never wire-format
-- jargon — `ciphertext` is labeled "Secret value" because that is what the
-- operator types into the writable-blank (the write-only rendering carries
-- the shield affordance by itself). en-GB seed per the entities-translations
-- precedent; further languages ride their own lane.

INSERT INTO storage.translations (key, language, value, created_by, updated_by)
VALUES
  ('storage.nav.vault_entries', 'en-GB', 'Vault entries', 'system', 'system'),
  ('storage.entities.vault_entry.singular', 'en-GB', 'Vault entry', 'system', 'system'),
  ('storage.entities.vault_entry.plural', 'en-GB', 'Vault entries', 'system', 'system'),
  ('storage.entities.vault_entry.write', 'en-GB', 'Write or rotate a vault secret', 'system', 'system'),
  ('storage.entities.vault_entry.fields.scope', 'en-GB', 'Scope', 'system', 'system'),
  ('storage.entities.vault_entry.fields.key', 'en-GB', 'Key', 'system', 'system'),
  ('storage.entities.vault_entry.fields.ciphertext', 'en-GB', 'Secret value', 'system', 'system'),
  ('storage.entities.vault_entry.fields.revision', 'en-GB', 'Revision', 'system', 'system')
ON CONFLICT DO NOTHING;
