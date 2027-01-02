-- Seed the privacy scan-catalog machinery (M-DP.3, feature-privacy-b3b4-foundations):
--   1. callable i18n for bedivere.scan_catalog_refresh — the census
--      label/description in the callables surface. Namespace follows the
--      translationKeyNs rule: bedivere.* keys live in bedivere.translations.
--   2. entity translations for scan_column_state (entities_ns "bedivere") —
--      the catalog rows are machine-written, the labels serve the read-only
--      exposure and the conformity composition.
-- English + Italian seeded; other locales BE-managed at runtime — same
-- precedent as every brick translation seed.

-- ═══ 1. callable i18n — the job census labels ═══

INSERT INTO bedivere.translations (key, language, value, created_by, updated_by)
VALUES
  ('bedivere.callable.scan_catalog_refresh.label', 'en-GB', 'Scan-catalog refresh', 'system', 'system'),
  ('bedivere.callable.scan_catalog_refresh.desc', 'en-GB', 'Re-reads the fleet self-declared column census from the service registry and converges the privacy scan catalog: discovers new columns, closes resolved ones, reopens columns that lost their protection, retires vanished ones.', 'system', 'system'),
  ('bedivere.callable.scan_catalog_refresh.label', 'it-IT', 'Aggiornamento catalogo scan', 'system', 'system'),
  ('bedivere.callable.scan_catalog_refresh.desc', 'it-IT', 'Rilegge il censimento colonne auto-dichiarato dalla flotta nel registro servizi e converge il catalogo privacy: scopre le colonne nuove, chiude quelle risolte, riapre quelle che hanno perso la protezione, ritira quelle sparite.', 'system', 'system')
ON CONFLICT DO NOTHING;

-- ═══ 2. entity translations — the scan catalog row labels ═══

INSERT INTO bedivere.translations (key, language, value, created_by, updated_by)
VALUES
  ('bedivere.entities.scan_column_state.singular', 'en-GB', 'Scan column state', 'system', 'system'),
  ('bedivere.entities.scan_column_state.plural', 'en-GB', 'Scan column states', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.service_code', 'en-GB', 'Service', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.entity', 'en-GB', 'Entity', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.column_name', 'en-GB', 'Column', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.status', 'en-GB', 'Scan status', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.suspected_type', 'en-GB', 'Suspected type', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.evidence_grade', 'en-GB', 'Evidence', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.scan_rate', 'en-GB', 'Scan rate', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.consecutive_clean', 'en-GB', 'Consecutive clean', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.hits', 'en-GB', 'Hits', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.last_scan_at', 'en-GB', 'Last scan', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.last_hit_at', 'en-GB', 'Last hit', 'system', 'system'),
  ('bedivere.entities.scan_column_state.singular', 'it-IT', 'Stato scansione colonna', 'system', 'system'),
  ('bedivere.entities.scan_column_state.plural', 'it-IT', 'Stati scansione colonne', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.service_code', 'it-IT', 'Servizio', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.entity', 'it-IT', 'Entità', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.column_name', 'it-IT', 'Colonna', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.status', 'it-IT', 'Stato scansione', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.suspected_type', 'it-IT', 'Tipo sospettato', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.evidence_grade', 'it-IT', 'Evidenza', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.scan_rate', 'it-IT', 'Frequenza scan', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.consecutive_clean', 'it-IT', 'Pulite consecutive', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.hits', 'it-IT', 'Rilevamenti', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.last_scan_at', 'it-IT', 'Ultimo scan', 'system', 'system'),
  ('bedivere.entities.scan_column_state.fields.last_hit_at', 'it-IT', 'Ultimo rilevamento', 'system', 'system')
ON CONFLICT DO NOTHING;
