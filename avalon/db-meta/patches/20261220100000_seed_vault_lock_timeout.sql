-- Auto-lock delay for the vault session, in seconds. Runtime config by
-- doctrine (never env): served fresh inside vault_key_material so a change
-- needs no service restart. 300s is the ratified product default.

INSERT INTO "vault"."config_entries" ("key", "value", "type", "label_key", "description_key", "reserved", "created_by", "updated_by")
VALUES
  ('lock_timeout_seconds', '300', 'number', 'system.settings.config.vault.lock_timeout_seconds.label', 'system.settings.config.vault.lock_timeout_seconds.description', false, 'system', 'system')
ON CONFLICT ("key") WHERE deleted_at IS NULL DO NOTHING;
