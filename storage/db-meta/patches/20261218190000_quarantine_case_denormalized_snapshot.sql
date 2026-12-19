-- S4 quarantine notification wiring (D1 ratified 2026-12-18): the quarantine
-- case denormalizes the snapshot facts a security notification needs —
-- extending the EXISTING denormalization pattern (engine/signature_version/
-- reason were already copied at case-open time: the case IS the snapshot of
-- facts at opening, readable and reviewable when the scan is long past).
-- The automatic entity event on case create then carries a mail-ready
-- payload with zero authored emission — the logical filename the admin
-- knows (objects.key), the namespace, the sha256 IOC — impossible to
-- forget for any future writer, authored-emission-free by construction.
-- Nullable, zero backfill: cases opened before this patch carry no
-- snapshot. Types mirror the source columns verbatim.
-- Forward-only: never edit shipped patches.

ALTER TABLE storage.quarantine_cases
  ADD COLUMN IF NOT EXISTS object_key text,
  ADD COLUMN IF NOT EXISTS namespace_code varchar(80),
  ADD COLUMN IF NOT EXISTS sha256 char(64),
  ADD COLUMN IF NOT EXISTS size_bytes bigint;
