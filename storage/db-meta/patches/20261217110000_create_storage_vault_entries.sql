-- Primebrick: entity → database patch
-- generatedAt: 2026-12-17T10:35:15.758Z
-- lane-note: statements verbatim from the compare-generated mixed patch
-- 20261217103515 — the drift riders (s3_credentials_pii creation, review-gated
-- char(64) ALTERs) belong to the FLE lane owner and were NOT extracted:
-- they surface in the next db:meta:compare for their owner's review.
-- This file ships ONLY the vault custody table family (arch-vault-kms M10 V1).

CREATE SCHEMA IF NOT EXISTS "storage";

CREATE TABLE IF NOT EXISTS "storage"."vault_entries" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "scope" varchar(100) NOT NULL,
  "key" varchar(200) NOT NULL,
  "revision" integer NOT NULL,
  "ciphertext" text NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "vault_entries_scope_key_revision_uq" ON "storage"."vault_entries" ("scope", "key", "revision") WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS "storage"."vault_entries_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('storage.vault_entries_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'storage.vault_entries_audit';

CREATE INDEX IF NOT EXISTS "vault_entries_audit_entity_uuid_idx" ON "storage"."vault_entries_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "vault_entries_audit_action_idx" ON "storage"."vault_entries_audit" ("action");
