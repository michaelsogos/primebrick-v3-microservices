-- W-SEQDER.1 — sequence-bound demonstration column on test_items.
-- doc_number: governed auto-numbered business code (@SequenceField) — the
-- write transaction allocates on omission, raw literals are refused typed.
-- Nullable: the SYSTEM fills it, never the client — existing rows carry NULL
-- and stay valid (system_generated is never required by construction).
ALTER TABLE "py_boilerplate"."test_items"
  ADD COLUMN IF NOT EXISTS "doc_number" varchar(30);
