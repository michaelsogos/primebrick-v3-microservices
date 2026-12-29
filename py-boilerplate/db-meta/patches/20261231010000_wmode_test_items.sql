-- W-WMODE.1 — write-modes demonstration columns on test_items.
-- external_ref: write-once (assignable once, frozen after first set);
-- pin_code: write-only (physically written, never echoed/projected).
-- Both nullable — existing rows carry NULL, the first-set lifecycle stays
-- expressible on them.
ALTER TABLE "py_boilerplate"."test_items"
  ADD COLUMN IF NOT EXISTS "external_ref" varchar(120),
  ADD COLUMN IF NOT EXISTS "pin_code" text;
