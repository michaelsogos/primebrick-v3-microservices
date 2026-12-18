-- Primebrick: KMS custody tables — FLE M2 (feature-field-security-fle piece 1/11).
-- USER DECISION 2026-12-14: schema `kms` owned (writer-is-owner doctrine,
-- coherent with `<schema>.crypto_keys` per-schema design — never `system`).
--
-- root_anchor: the root key wrapped WITH THE PASSPHRASE (anchorseal:v1
-- self-describing envelope). The durability layer: keys die exactly when
-- the data dies (PG dies = data dies anyway). Append-only per generation —
-- rotation adds rows, never mutates. NEVER plaintext key material here:
-- the anchor is ciphertext wrapped by a passphrase the system never stores.
--
-- ceremony_ledger: append-only ceremony metadata — fingerprints/progress
-- rows ONLY. NEVER share cleartext, NEVER confirmation code cleartext
-- (piece 11 ratified: only the sha256 fingerprint of the code persists).

CREATE TABLE IF NOT EXISTS "kms"."root_anchor" (
  "generation" int4 NOT NULL,
  "wrapped_root" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY ("generation")
);

CREATE TABLE IF NOT EXISTS "kms"."ceremony_ledger" (
  "id" BIGSERIAL PRIMARY KEY,
  "kind" text NOT NULL,
  "share_index" int4,
  "recipient" text,
  "code_fingerprint" text,
  "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "ceremony_ledger_kind_idx" ON "kms"."ceremony_ledger" ("kind");
