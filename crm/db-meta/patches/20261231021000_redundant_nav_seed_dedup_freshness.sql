-- P13 follow-up: cache freshness signal for the redundant-nav-seed dedup.
--
-- The translations read-side freshness probe rebuilds a cached dict only when
-- the table's max(updated_at) moves past the cache build time
-- (lancelot translations.service.ts readI18nDict). Soft-delete SQL patches
-- write deleted_at/version but historically not updated_at — so the dedup
-- patch applied moments ago is invisible to the cache for up to the 6h TTL.
-- Deletion IS a modification: application-driven soft-deletes bump updated_at
-- through the DAL write path, and patch-driven ones must converge to the same
-- shape. This patch completes the signal for exactly the rows retired by
-- 20261231020000_redundant_nav_seed_dedup.sql — no content change, no
-- resurrection, purely the timestamp the probe is designed to watch.

UPDATE crm.translations
SET updated_at = now(), updated_by = 'migration-redundant-nav-seed-dedup'
WHERE key IN ('crm.customers_deleted_at_reasons.nav', 'crm.customers_deleted_at_reason_graphs.nav')
  AND deleted_at IS NOT NULL
  AND deleted_by = 'migration-redundant-nav-seed-dedup';
