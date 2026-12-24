-- Primebrick: vault M10 V3 — vault_entries_audit changed_by_name snapshot column (arch-vault-kms).
--
-- The V1 vault patch (20261217110000) materialized vault_entries_audit with the
-- pre-snapshot audit shape: changed_by_name is absent, while AuditLogEntity
-- writes it unconditionally since 20270102090000_audit_snapshot. Every governed
-- vault write therefore failed its audit INSERT silently (fire-and-forget catch)
-- — the rows landed, the audit evidence did not (spec G11 evidence 2026-12-17).
-- The shape drift was invisible to db:meta:compare because audit tables are
-- partition-machinery materialized, never entity-driven.
--
-- ALTER on the partitioned parent cascades to every partition by construction
-- (audit_snapshot precedent). The table is empty in every environment where the
-- drift existed — audit writes never landed — so no backfill can ever be needed;
-- the UPDATE is written anyway for shape-parity with the snapshot patch canon.

ALTER TABLE storage.vault_entries_audit ADD COLUMN IF NOT EXISTS changed_by_name text;

UPDATE storage.vault_entries_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[4][0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE storage.vault_entries_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
