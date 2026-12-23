-- scan_l3_clamav_enabled = true — sempre, dev incluso (user directive
-- 2026-12-23: "WARMUP AUTOMATICO SEMPRE, MAI DISATTIVARLO IN DEV").
--
-- History: the S4.3-era patch 20261216200000 forced the key to 'false' with
-- an explicitly temporary motivation — "no clamd engine exists in the dev
-- stack until S4.5 ships avscan". S4.5 shipped (waker + ephemeral avscan
-- worker, provisioned in prime-infra), yet nothing ever re-enabled the key:
-- dev ran with the antivirus layer disabled as a stale leftover, and the
-- unconditional UPDATE in the old patch re-forced 'false' on every fresh
-- install replay. Meanwhile the live dev database lost the row entirely
-- (mechanism uncensused — dev surgery history), which the bytepath reads
-- as disabled all the same (`=== 'true'` fails on a missing key).
--
-- Upsert semantics by construction: the row must exist AND be true in both
-- worlds — missing-row databases (live dev) and false-valued databases
-- (fresh replays through the S4.3 update) converge to the same end state.
-- Guarded SELECT-insert instead of ON CONFLICT: the key uniqueness lives in
-- a PARTIAL index (WHERE deleted_at IS NULL) which conflict-inference cannot
-- match — the guard shape is constraint-agnostic (measured failure
-- 2026-12-23: "no unique or exclusion constraint matching the ON CONFLICT
-- specification"). Forward-only: never edit shipped patches.

INSERT INTO "avalon"."config_entries" ("key", "value", "type", "label_key", "description_key", "reserved", "created_by", "updated_by")
SELECT 'scan_l3_clamav_enabled', 'true', 'boolean', 'storage.settings.config.scan_l3.label', 'storage.settings.config.scan_l3.description', false, 'system', 'system'
WHERE NOT EXISTS (SELECT 1 FROM "avalon"."config_entries" WHERE "key" = 'scan_l3_clamav_enabled');

UPDATE "avalon"."config_entries"
   SET value = 'true', updated_at = clock_timestamp(), updated_by = 'system'
 WHERE key = 'scan_l3_clamav_enabled' AND value <> 'true';
