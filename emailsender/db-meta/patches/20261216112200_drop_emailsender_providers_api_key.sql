-- Primebrick: entity → database patch
-- PRIVACY B1 contract step (expand-migrate-contract): the plaintext api_key
-- base column is dropped AFTER the migration sealed every value into
-- providers_pii through the governed write path (open-fidelity verified
-- byte-identical, hashes in the B1 plan ledger). The schema-diff machinery
-- deliberately never drops DB-only columns — this contract patch is
-- hand-authored per the ratified migration doctrine.

ALTER TABLE "emailsender"."providers" DROP COLUMN IF EXISTS "api_key";
