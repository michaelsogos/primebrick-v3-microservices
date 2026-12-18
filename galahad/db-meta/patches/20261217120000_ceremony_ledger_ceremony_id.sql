-- Primebrick: ceremony_ledger ceremony correlation — FLE M8 (feature-field-security-fle piece 11).
--
-- The ledger is append-only across abort/redo cycles and future rotations:
-- without a correlation id the custody dashboard cannot scope recipient and
-- confirmation rows to the ceremony they belong to — the derivation would
-- be ambiguous the first time an aborted ceremony is redone. ceremony_id is
-- minted at initiation and threaded through every row of that ceremony,
-- including the ceremony_committed marker the dashboard derivation keys on.
--
-- Nullable by design: rows written by pre-M8 builds simply carry no
-- correlation — they degrade honestly (no recipient metadata derivable)
-- instead of being retroactively misattributed.

ALTER TABLE "kms"."ceremony_ledger"
  ADD COLUMN IF NOT EXISTS "ceremony_id" uuid;

CREATE INDEX IF NOT EXISTS "ceremony_ledger_ceremony_id_idx"
  ON "kms"."ceremony_ledger" ("ceremony_id");
