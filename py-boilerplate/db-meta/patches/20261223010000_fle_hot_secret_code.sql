-- Primebrick: FLE RAM query plane demonstration (W-FLE.5) — secret_code hot.
-- Additive-only by doctrine: one text column in the ext table, ciphertext-only
-- at rest exactly like its cold sibling. The hot fact is a DECLARATION fact
-- (the entity class), never a physical shape — the DDL is indistinguishable
-- from a cold column, and that IS the doctrine made physical: query power
-- lives in the owner-process RAM index, not in the storage layout.

ALTER TABLE "py_boilerplate"."test_items_pii" ADD COLUMN IF NOT EXISTS "secret_code" text;
