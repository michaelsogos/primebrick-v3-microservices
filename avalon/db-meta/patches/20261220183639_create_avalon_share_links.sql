-- Primebrick: entity → database patch (share_links only — foreign drift s3_credentials_pii/crypto_keys excluded, owned by their lanes)
-- generatedAt: 2026-12-20T18:36:39.628Z
CREATE TABLE IF NOT EXISTS "avalon"."share_links" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "object_uuid" uuid NOT NULL,
  "token_hash" varchar(64) NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "burn_after_read" boolean DEFAULT false NOT NULL,
  "use_count" int4 DEFAULT 0 NOT NULL,
  "consumed_at" timestamptz,
  "revoked_at" timestamptz,
  "creator_user_uuid" uuid NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE TABLE IF NOT EXISTS "avalon"."share_links_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('avalon.share_links_audit', 'changed_at', '1 month', 'range');
UPDATE partman.part_config SET retention = '12 months', retention_keep_table = false WHERE parent_table = 'avalon.share_links_audit';

CREATE INDEX IF NOT EXISTS "share_links_audit_entity_uuid_idx" ON "avalon"."share_links_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "share_links_audit_action_idx" ON "avalon"."share_links_audit" ("action");

CREATE UNIQUE INDEX IF NOT EXISTS "share_links_token_hash_uq" ON "avalon"."share_links" ("token_hash") WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS "share_links_object_uuid_idx" ON "avalon"."share_links" ("object_uuid") WHERE deleted_at IS NULL;

CREATE SCHEMA IF NOT EXISTS "avalon";