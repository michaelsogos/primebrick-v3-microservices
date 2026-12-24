-- vault_entries.current — the dict-shape browse flag (arch-object-storage
-- S-VAULT G2). The ratified browse is one row per key: the CURRENT revision.
-- History rows never disappear (immutable append-only audit), they simply
-- stop being noise in the default list. The write surface maintains the
-- flag inside the same transaction as the rotation insert.
--
-- Backfill: exactly one current row per (scope, key) — the max revision
-- among non-deleted rows. Rows are few and writes are rare: the denorm is
-- trivially cheap insurance for a correct relational answer.

ALTER TABLE avalon.vault_entries
  ADD COLUMN IF NOT EXISTS current boolean NOT NULL DEFAULT false;

UPDATE avalon.vault_entries AS ve
SET current = true
WHERE ve.deleted_at IS NULL
  AND ve.revision = (
    SELECT MAX(newer_rows.revision)
    FROM avalon.vault_entries AS newer_rows
    WHERE newer_rows.scope = ve.scope
      AND newer_rows.key = ve.key
      AND newer_rows.deleted_at IS NULL
  );

-- Safety net for hand-damaged databases: never two current rows per key.
-- The partial unique index makes the invariant physical, not conventional.
CREATE UNIQUE INDEX IF NOT EXISTS vault_entries_one_current_per_key
  ON avalon.vault_entries (scope, key)
  WHERE current = true AND deleted_at IS NULL;
