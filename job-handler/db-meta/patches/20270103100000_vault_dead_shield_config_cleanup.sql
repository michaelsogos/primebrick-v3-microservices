-- Primebrick: vault M10 V1 — dead shield/gateway config cleanup (arch-vault-kms).
--
-- The shared client-shield verification was demolished platform-wide by the
-- internal-trust campaign WP-5 (2026-11-26): trust is proof-of-possession
-- signing, never a transmitted secret. These config rows were dead since —
-- never read, never verified, never attached outbound — and V1 removed the
-- last dead-code readers. Physical removal, never soft-delete: a soft-deleted
-- row would RETAIN the secret-shaped value and defeat the hygiene purpose.
-- Idempotent by construction: deleting zero rows is a no-op.

DELETE FROM job.config_entries
 WHERE key IN ('gateway_public_secret','gateway_public_secret_header','service_client_shield_secret','service_client_shield_secret_header','service_client_shield_key');
