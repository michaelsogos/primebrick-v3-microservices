-- Primebrick: vault M10 V3 — vault explorer UX translations, it-IT (arch-vault-kms).
--
-- The operator-facing Italian experience: the en-GB seed alone surfaces raw
-- translation keys in an Italian session (no cross-language fallback on the
-- read path — evidence 2026-12-17 browser proof). Copy doctrine: explanatory,
-- never wire-format jargon — the ciphertext field is "Valore del segreto"
-- because that is what the operator types into the writable-blank.

INSERT INTO storage.translations (key, language, value, created_by, updated_by)
VALUES
  ('storage.nav.vault_entries', 'it-IT', 'Segreti del vault', 'system', 'system'),
  ('storage.entities.vault_entry.singular', 'it-IT', 'Segreto del vault', 'system', 'system'),
  ('storage.entities.vault_entry.plural', 'it-IT', 'Segreti del vault', 'system', 'system'),
  ('storage.entities.vault_entry.write', 'it-IT', 'Scrivi o ruota un segreto', 'system', 'system'),
  ('storage.entities.vault_entry.fields.scope', 'it-IT', 'Ambito', 'system', 'system'),
  ('storage.entities.vault_entry.fields.key', 'it-IT', 'Chiave', 'system', 'system'),
  ('storage.entities.vault_entry.fields.ciphertext', 'it-IT', 'Valore del segreto', 'system', 'system'),
  ('storage.entities.vault_entry.fields.revision', 'it-IT', 'Revisione', 'system', 'system')
ON CONFLICT DO NOTHING;
