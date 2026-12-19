-- Primebrick: kms.config_entries physical alignment to the canonical Auditable
-- truth — the drift the boot check correctly reported since the service birth.
--
-- The table was born with legacy physical defaults (now(), no created_by
-- default, a full unique index) while the platform-wide canonical family —
-- verified empirically across ai/boilerplate/chancellor/crm/herald/job/storage
-- on 2026-12-18 — carries the Auditable mixin truth:
--   created_at/updated_at  DEFAULT clock_timestamp()   (wall-clock at the write,
--                                                        not transaction start)
--   created_by/updated_by  DEFAULT 'system'
--   config_entries_key_uq  UNIQUE (key) WHERE deleted_at IS NULL
--                                                        (soft-deleted keys never
--                                                        block reuse — the canonical
--                                                        lifecycle semantic)
--
-- The declaration was never lying — the door was built wrong. This patch
-- rebuilds the door. All operations are metadata-only or small-index rebuilds:
-- no table rewrite, no data mutation, no downtime semantics.
--
-- devproof/py_brick_test carry the same birth defect (same census evidence) —
-- they are fixture/test lanes outside this service's boundary; each owner
-- lane repairs its own.

ALTER TABLE "kms"."config_entries" ALTER COLUMN created_at SET DEFAULT clock_timestamp();
ALTER TABLE "kms"."config_entries" ALTER COLUMN updated_at SET DEFAULT clock_timestamp();
ALTER TABLE "kms"."config_entries" ALTER COLUMN created_by SET DEFAULT 'system';
ALTER TABLE "kms"."config_entries" ALTER COLUMN updated_by SET DEFAULT 'system';

-- Index re-shape: the full unique index already guarantees no two live rows
-- share a key, so the partial replacement can never fail on existing data.
DROP INDEX IF EXISTS "kms"."config_entries_key_uq";
CREATE UNIQUE INDEX "config_entries_key_uq" ON "kms"."config_entries" USING btree ("key") WHERE (deleted_at IS NULL);
