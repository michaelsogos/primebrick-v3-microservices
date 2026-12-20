-- S-QUOTA+RETENTION slice (feature-drive-file-explorer) — policy entities per
-- the ratified model (user verbatim 2026-12-20, BINDING):
--
-- QUOTA (F4 + D1=A): hard quota per DISCO. avalon.quota_policies rows:
--   - the GLOBAL singleton (namespace_uuid NULL) — the default cap for
--     PERSONAL disks (namespaces carrying owner_user_uuid), plus the warn
--     thresholds (remaining-percent 10/5/1, configurable; the final block
--     is never configurable)
--   - per-namespace overrides — one row per disk, cap wins over the default
--   Ownerless/platform namespaces are NEVER capped implicitly — machine
--   pipelines are protected by construction; only an explicit override caps
--   them.
--
-- RETENTION (verbatim + D2=C): avalon.retention_policies rows:
--   - the GLOBAL singleton (object_uuid NULL) — shape by_count keep 3 seeded
--   - per-file overrides — one row per object, wins over the default
--   shapes: off / by_count(keep_versions) / by_date(keep_interval)
--   The retention governs HISTORIC versions only — the current version is
--   never counted, never purged (verbatim user reminder, binding).
--
-- Both tables: exactly one global singleton enforced by a constant-key
-- partial unique, override uniqueness per target, live-row scoped.

CREATE TABLE IF NOT EXISTS "avalon"."retention_policies" (
  "uuid" uuid NOT NULL,
  "object_uuid" uuid NULL,
  "shape" text NOT NULL,
  "keep_versions" integer NULL,
  "keep_interval" text NULL,
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text NOT NULL,
  "version" bigint DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz NULL,
  "deleted_by" text NULL,
  PRIMARY KEY ("uuid"),
  CONSTRAINT "retention_policies_shape_chk" CHECK ("shape" IN ('off', 'by_count', 'by_date')),
  CONSTRAINT "retention_policies_params_chk" CHECK (
    ("shape" = 'by_count' AND "keep_versions" IS NOT NULL AND "keep_interval" IS NULL)
    OR ("shape" = 'by_date' AND "keep_interval" IS NOT NULL AND "keep_versions" IS NULL)
    OR ("shape" = 'off' AND "keep_versions" IS NULL AND "keep_interval" IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "retention_policies_live_object_uq" ON "avalon"."retention_policies" ("object_uuid") WHERE "object_uuid" IS NOT NULL AND "deleted_at" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "retention_policies_live_global_uq" ON "avalon"."retention_policies" ((('global'::text))) WHERE "object_uuid" IS NULL AND "deleted_at" IS NULL;

CREATE TABLE IF NOT EXISTS "avalon"."quota_policies" (
  "uuid" uuid NOT NULL,
  "namespace_uuid" uuid NULL,
  "cap_bytes" bigint NOT NULL,
  "warn_remaining_pct_notice" integer NULL,
  "warn_remaining_pct_warning" integer NULL,
  "warn_remaining_pct_critical" integer NULL,
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text NOT NULL,
  "version" bigint DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz NULL,
  "deleted_by" text NULL,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "quota_policies_live_ns_uq" ON "avalon"."quota_policies" ("namespace_uuid") WHERE "namespace_uuid" IS NOT NULL AND "deleted_at" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "quota_policies_live_global_uq" ON "avalon"."quota_policies" ((('global'::text))) WHERE "namespace_uuid" IS NULL AND "deleted_at" IS NULL;

-- Seeds — the ratified defaults: retention by_count keep 3 historic versions;
-- personal-disk default cap 10 GiB with the 10/5/1 remaining-percent warnings.
INSERT INTO "avalon"."retention_policies" (uuid, object_uuid, shape, keep_versions, created_by, updated_by)
VALUES ('a0ebc000-0000-4000-8000-000000000051', NULL, 'by_count', 3, 'system:seed', 'system:seed')
ON CONFLICT DO NOTHING;

INSERT INTO "avalon"."quota_policies" (uuid, namespace_uuid, cap_bytes, warn_remaining_pct_notice, warn_remaining_pct_warning, warn_remaining_pct_critical, created_by, updated_by)
VALUES ('a0ebc000-0000-4000-8000-000000000052', NULL, 10737418240, 10, 5, 1, 'system:seed', 'system:seed')
ON CONFLICT DO NOTHING;
