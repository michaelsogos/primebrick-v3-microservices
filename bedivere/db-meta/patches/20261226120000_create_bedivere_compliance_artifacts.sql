-- Primebrick: entity → database patch
-- compliance_artifacts — the conformity custody archive (P6, ratifiche utente
-- D1-A/D2-A 2026-12-26): machine-written only through bedivere.custody.deposit,
-- retention INFINITE by ratification (retention-zero postura ammessa
-- 2026-12-23) — NESSUN retention config su partman né sulla tabella dati:
-- l'archivio compliance sopravvive ad ogni cleanup operativo, per design.

CREATE TABLE IF NOT EXISTS "bedivere"."compliance_artifacts" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "generation_log_uuid" uuid NOT NULL,
  "template_code" varchar(120) NOT NULL,
  "document_class" varchar(40) DEFAULT 'compliance' NOT NULL,
  "requester_user_uuid" uuid,
  "object_uuid" uuid NOT NULL,
  "file_path" text NOT NULL,
  "sha256" varchar(64) NOT NULL,
  "bytes" bigint NOT NULL,
  "file_name" text NOT NULL,
  "generated_at" timestamptz,
  PRIMARY KEY ("uuid")
);

CREATE INDEX IF NOT EXISTS "compliance_artifacts_generation_log_idx" ON "bedivere"."compliance_artifacts" ("generation_log_uuid");
CREATE INDEX IF NOT EXISTS "compliance_artifacts_template_code_idx" ON "bedivere"."compliance_artifacts" ("template_code");

CREATE TABLE IF NOT EXISTS "bedivere"."compliance_artifacts_audit" (
  "uuid" uuid NOT NULL DEFAULT uuidv7(),
  "entity_uuid" uuid NOT NULL,
  "action" text NOT NULL,
  "changed_at" timestamptz NOT NULL,
  "changed_by" text NOT NULL DEFAULT 'system',
  "changed_by_name" text,
  "version" integer NOT NULL,
  "delta" jsonb NOT NULL,
  PRIMARY KEY ("uuid", "changed_at")
) PARTITION BY RANGE ("changed_at");

SELECT partman.create_parent('bedivere.compliance_artifacts_audit', 'changed_at', '1 month', 'range');
-- NESSUNA retention impostata: l'audit trail della custodia è parte della
-- evidenza legale — il default partman senza retention è la postura ratificata.

CREATE INDEX IF NOT EXISTS "compliance_artifacts_audit_entity_uuid_idx" ON "bedivere"."compliance_artifacts_audit" ("entity_uuid");
CREATE INDEX IF NOT EXISTS "compliance_artifacts_audit_action_idx" ON "bedivere"."compliance_artifacts_audit" ("action");
