-- Format validation layer (feature-drive-file-explorer TIC 2027-01-01,
-- ratifiche utente D1/D2/D3): the L2 extension between hash reputation and
-- antivirus — bytes must structurally BE what the file claims to be.
-- scan_state gains 'invalid' (convicted at birth, never servable, fail-closed
-- by the same serving gate); quarantine case_type gains the two conviction
-- classes verbatim ratified: mime_mismatch (D1 — the file IS a valid
-- something, just not what its name declares) and invalid_format (the bytes
-- are no valid format at all). scan_events evidence vocabulary extended
-- coherently. Forward-only: never edit shipped patches.

-- 1. scan_state vocabulary — 'invalid' joins the terminal problem states.
ALTER TABLE avalon.object_versions DROP CONSTRAINT object_versions_scan_state_check;
ALTER TABLE avalon.object_versions ADD CONSTRAINT object_versions_scan_state_check
  CHECK (scan_state IN ('pending', 'clean', 'infected', 'error', 'invalid'));

-- 2. case_type vocabulary — the two conviction classes fit varchar(16):
-- 'invalid_format' is 14 chars, 'mime_mismatch' 13.
ALTER TABLE avalon.quarantine_cases DROP CONSTRAINT quarantine_cases_case_type_check;
ALTER TABLE avalon.quarantine_cases ADD CONSTRAINT quarantine_cases_case_type_check
  CHECK (case_type IN ('infected', 'scan_error', 'invalid_format', 'mime_mismatch'));

-- 3. the structural gate — a quarantine case exists only for a version whose
-- scan is a non-clean problem state. 'invalid' is exactly such a state:
-- convicted, never servable, never clean.
CREATE OR REPLACE FUNCTION avalon.storage_quarantine_cases_require_infected() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  version_state text;
BEGIN
  SELECT scan_state INTO version_state FROM avalon.object_versions WHERE uuid = NEW.object_version_uuid;
  IF version_state IS NULL THEN
    RAISE EXCEPTION 'quarantine case references a missing object version';
  END IF;
  IF version_state NOT IN ('infected','error','invalid') THEN
    RAISE EXCEPTION 'quarantine case requires scan_state infected, error or invalid';
  END IF;
  RETURN NEW;
END;
$$;

-- 4. scan evidence vocabulary — the format layer reports under its own name,
-- 'invalid' is its conviction result.
ALTER TABLE avalon.scan_events DROP CONSTRAINT scan_events_layer_check;
ALTER TABLE avalon.scan_events ADD CONSTRAINT scan_events_layer_check
  CHECK (layer IN ('l1_hash_reputation', 'l2_structural_validation', 'l2_format_validation', 'l3_clamav'));

ALTER TABLE avalon.scan_events DROP CONSTRAINT scan_events_result_check;
ALTER TABLE avalon.scan_events ADD CONSTRAINT scan_events_result_check
  CHECK (result IN ('clean', 'infected', 'error', 'rejected', 'invalid'));

-- 5. user-facing copy (tone-of-voice rules: what the thing IS for the user —
-- the ratified error names stay recognizable verbatim because the user
-- literally named them: "errore specifico MIME TYPE MISMATCH").
INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.files.scan.state_invalid', 'en-GB', 'Invalid format', 'system', 'system'),
  ('avalon.files.scan.state_invalid', 'it-IT', 'Formato non valido', 'system', 'system'),
  ('avalon.files.scan.class_mime_mismatch', 'en-GB', 'MIME type mismatch', 'system', 'system'),
  ('avalon.files.scan.class_mime_mismatch', 'it-IT', 'MIME TYPE MISMATCH', 'system', 'system'),
  ('avalon.files.scan.class_invalid_format', 'en-GB', 'Invalid format', 'system', 'system'),
  ('avalon.files.scan.class_invalid_format', 'it-IT', 'FORMATO NON VALIDO', 'system', 'system'),
  ('avalon.files.scan.explain_mime_mismatch', 'en-GB', 'The content of this file is a valid {detected}, but its name declares it is a {claimed}. The file is in quarantine: preview and download are disabled.', 'system', 'system'),
  ('avalon.files.scan.explain_mime_mismatch', 'it-IT', 'Il contenuto di questo file è un valido {detected}, ma il suo nome dichiara che è un {claimed}. Il file è in quarantena: anteprima e download sono disabilitati.', 'system', 'system'),
  ('avalon.files.scan.explain_invalid_format', 'en-GB', 'The content of this file is not a valid {claimed} nor any other readable format — it may be corrupted or incomplete. The file is in quarantine: preview and download are disabled.', 'system', 'system'),
  ('avalon.files.scan.explain_invalid_format', 'it-IT', 'Il contenuto di questo file non è un {claimed} valido né alcun altro formato leggibile — potrebbe essere corrotto o incompleto. Il file è in quarantena: anteprima e download sono disabilitati.', 'system', 'system'),
  ('avalon.files.actions.rescan', 'en-GB', 'Scan again', 'system', 'system'),
  ('avalon.files.actions.rescan', 'it-IT', 'Ripeti scansione', 'system', 'system'),
  ('avalon.files.actions.rescan_done', 'en-GB', 'Scan completed: {summary}', 'system', 'system'),
  ('avalon.files.actions.rescan_done', 'it-IT', 'Scansione completata: {summary}', 'system', 'system')
ON CONFLICT DO NOTHING;
