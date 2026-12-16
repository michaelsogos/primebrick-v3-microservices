-- S4.5 scan-error quarantine (user-ratified Q4 override 2026-12-16): a scan
-- that exhausts its retry budget lands in the SAME quarantine governance as an
-- infected file — visible in the console under the "fail con errore" grouping,
-- original error persisted in scan_events detail for investigation.
-- Forward-only: never edit shipped patches.

-- case_type — immutable discriminator stamped at creation. The grouping must
-- survive later reclassification (a retried error version can turn clean while
-- the case remains evidence of what happened).
ALTER TABLE storage.quarantine_cases
  ADD COLUMN IF NOT EXISTS case_type varchar(16) NOT NULL DEFAULT 'infected'
  CHECK (case_type IN ('infected','scan_error'));

-- Relax the structural gate: a quarantine case exists only for a version whose
-- scan is a non-clean problem state (infected OR error) — never for pending or
-- clean versions. The enforcement stays physical: no application path can
-- fabricate a quarantine case for a healthy version.
CREATE OR REPLACE FUNCTION storage.storage_quarantine_cases_require_infected() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  version_state text;
BEGIN
  SELECT scan_state INTO version_state FROM storage.object_versions WHERE uuid = NEW.object_version_uuid;
  IF version_state IS NULL THEN
    RAISE EXCEPTION 'quarantine case references a missing object version';
  END IF;
  IF version_state NOT IN ('infected','error') THEN
    RAISE EXCEPTION 'quarantine case requires scan_state infected or error';
  END IF;
  RETURN NEW;
END;
$$;
