-- W-IANA — datetime/IANA pair demonstration: starts_at (timestamptz) and
-- starts_at_tz (text) on test_items, both nullable so every coherence shape
-- is expressible. The pair binding is a class fact (iana_of on the zone
-- column), the atomicity is enforced at the write-envelope validation —
-- never a database constraint: key-presence XOR is a wire contract, and the
-- DB layer must accept any repair path the validation layer refuses (the
-- columns are independent physical storage, atomicity is wire semantics).

ALTER TABLE "py_boilerplate"."test_items"
  ADD COLUMN IF NOT EXISTS "starts_at" timestamptz;

ALTER TABLE "py_boilerplate"."test_items"
  ADD COLUMN IF NOT EXISTS "starts_at_tz" text;
