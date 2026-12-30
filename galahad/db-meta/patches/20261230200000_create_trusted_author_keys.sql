-- Wave-3 module certification (arch-module-certification.md §9.3) —
-- trusted_author_keys: the registry of author public keys the operator of
-- THIS installation decided to trust. Physical infra table (never an
-- entity): the custody-plane registry, written only through the signed
-- write-path of the trust-registry service.
--
-- row_signature: ed25519 over the canonical JSON of the content fields
-- (uuid, author_label, public_key, fingerprint, trust_level, status),
-- signed with the registry key derived from the mesh root — NEVER stored
-- anywhere. A row inserted or mutated by hand through the shared database
-- credential cannot carry a valid signature: the KMS treats it as
-- inexistent and surfaces the corruption.

CREATE TABLE IF NOT EXISTS "galahad"."trusted_author_keys" (
  "uuid" uuid DEFAULT gen_random_uuid() NOT NULL,
  "author_label" text NOT NULL,
  "public_key" text NOT NULL,
  "fingerprint" text NOT NULL,
  "trust_level" text NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "row_signature" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY ("uuid")
);

CREATE UNIQUE INDEX IF NOT EXISTS "trusted_author_keys_fingerprint_uq" ON "galahad"."trusted_author_keys" ("fingerprint");
