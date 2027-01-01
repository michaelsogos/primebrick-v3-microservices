-- Repair the cross-lane changed_by_name debt on bedivere audit tables
-- (DECISIONS 2026-12-30: "patch speculare per-schema changed_by_name sulle
-- audit table di servizio — finché manca, ogni scrittura audit muore
-- silenziosa"). Census 2027-01-01 evening (measured live): three bedivere
-- audit tables miss the column — conformity_events_audit (slice-A era),
-- rate_limit_measurements_audit, rate_limit_recommendations_audit. The
-- drift was surfaced end-to-end by the SLICE-C C1 detector itself: every
-- conformity_events INSERT spawned a real AUDIT_WRITE_FAILURE anomaly
-- (42703) in the register — the proof the detection architecture catches
-- real platform rot, not only provocations.
--
-- Canonical shape mirrored from the healthy tables (security_anomalies_audit
-- census): text, nullable, no default — the frozen attribution snapshot
-- written by the dal audit-port at write time.
--
-- The schema-diff tooling does not model audit-table evolution (measured:
-- db:meta:compare reports "no drift" against this exact gap) — the patch
-- is hand-written per the ratified debt-payoff duty; the machinery gap is
-- ledgered as a cross-lane finding for the dal owner.

ALTER TABLE bedivere.conformity_events_audit
  ADD COLUMN IF NOT EXISTS "changed_by_name" text;

ALTER TABLE bedivere.rate_limit_measurements_audit
  ADD COLUMN IF NOT EXISTS "changed_by_name" text;

ALTER TABLE bedivere.rate_limit_recommendations_audit
  ADD COLUMN IF NOT EXISTS "changed_by_name" text;
