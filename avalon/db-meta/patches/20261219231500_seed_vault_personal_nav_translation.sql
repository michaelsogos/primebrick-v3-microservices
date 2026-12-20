-- feature-user-vault-zeroknowledge migration (2026-12-19) — nav leaf label for
-- the zero-knowledge USER vault personal page, inside the avalon module after
-- the brick death. NEVER confuse with avalon.nav.vault_entries (the operative
-- machine-secrets custody — object-storage lane perimeter): this leaf is the
-- person's own secrets product. Copy doctrine: what it is for the person,
-- never wire-format jargon.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.nav.vault_personal', 'en-GB', 'Personal vault', 'system', 'system'),
  ('avalon.nav.vault_personal', 'it-IT', 'Vault personale', 'system', 'system')
ON CONFLICT DO NOTHING;
