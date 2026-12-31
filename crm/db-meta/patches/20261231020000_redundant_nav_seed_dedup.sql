-- P13: retire the two redundant `.nav` seeds of the customer.deleted_at
-- @ReasonOf companion entities.
--
-- The P12 wave-7 plural composition inputs are byte-identical copies of these
-- nav seeds in every supported language (calco verbatim by design). Since the
-- composition machinery (dict: plural verbatim) resolves the same label at
-- read time — as it already does for the 14 seedless routes of this module —
-- the authored rows are pure redundancy: two drifting sources for one label.
-- The enrollment gate REDUNDANT_NAV_SEED refuses crm's service.register for
-- exactly this duplication, leaving the brick offline. Deletion is invisible
-- to the user by construction: the composed fallback produces byte-identical
-- labels in all 7 languages, pt-PT included.
--
-- Precedent shape: 20261115210000_version_history_actions_dedup.sql.

UPDATE crm.translations
SET deleted_at = now(), deleted_by = 'migration-redundant-nav-seed-dedup', version = version + 1
WHERE key IN ('crm.customers_deleted_at_reasons.nav', 'crm.customers_deleted_at_reason_graphs.nav')
  AND deleted_at IS NULL;
