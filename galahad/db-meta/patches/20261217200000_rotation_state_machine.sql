-- Primebrick: KMS rotation state machine — FLE M9 (feature-field-security-fle
-- piece 10 fork C ratificata + piece 11 anatomy point 4: "rotation state
-- machine vive in PG-metadata, MAI in Redis — Redis porta solo materiale
-- vivo").
--
-- rotation: one row per rotation ceremony — SINGULAR fleet-wide while active
-- (D9.3: never overlapping windows; the partial unique index enforces it
-- physically, not by convention). generation is the NEW generation the fleet
-- rotates TO. state machine: rotating → sweeping → retired — retirement
-- happens ONLY at total sweep completion, never forced (piece 10.5: sarebbe
-- data death).
--
-- rotation_schema: per-schema completion truth — written BY THE KMS ITSELF
-- deriving from ground-truth inspection of each owner schema's crypto_keys
-- (D9.12): zero stale-generation live rows = complete. Never a cross-service
-- write channel — schema sovereignty is absolute.

CREATE TABLE IF NOT EXISTS "kms"."rotation" (
  "rotation_id" uuid NOT NULL,
  "generation" int4 NOT NULL,
  "state" text NOT NULL,
  "ceremony_id" text NULL,
  "started_at" timestamptz DEFAULT now() NOT NULL,
  "retired_at" timestamptz NULL,
  PRIMARY KEY ("rotation_id")
);

-- Singularity enforcement — at most ONE active rotation fleet-wide, ever.
-- Overlapping windows are refused at the storage layer, not by promise.
CREATE UNIQUE INDEX IF NOT EXISTS "rotation_single_active"
  ON "kms"."rotation" ((1))
  WHERE "state" IN ('rotating', 'sweeping');

CREATE TABLE IF NOT EXISTS "kms"."rotation_schema" (
  "rotation_id" uuid NOT NULL REFERENCES "kms"."rotation" ("rotation_id"),
  "schema" text NOT NULL,
  "completed_at" timestamptz NULL,
  PRIMARY KEY ("rotation_id", "schema")
);
