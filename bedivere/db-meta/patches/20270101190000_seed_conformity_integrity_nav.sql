-- Seed bedivere.translations — the integrity-and-audit section nav key
-- (arch-conformity-center SLICE-C WAVE C2, 2027-01-01). Pattern: the
-- conformity-center slice-A seed (20270101162000) — seven languages,
-- machine-stamped system actor. The key drives the sidebar leaf and the
-- breadcrumb/title of the section route.

INSERT INTO bedivere.translations (key, language, value, created_by, updated_by)
VALUES
  ('bedivere.nav.conformity_integrity', 'it-IT', 'Integrità e audit', 'system', 'system'),
  ('bedivere.nav.conformity_integrity', 'en-GB', 'Integrity and audit', 'system', 'system'),
  ('bedivere.nav.conformity_integrity', 'en-US', 'Integrity and audit', 'system', 'system'),
  ('bedivere.nav.conformity_integrity', 'de-DE', 'Integrität und Audit', 'system', 'system'),
  ('bedivere.nav.conformity_integrity', 'es-ES', 'Integridad y auditoría', 'system', 'system'),
  ('bedivere.nav.conformity_integrity', 'fr-FR', 'Intégrité et audit', 'system', 'system'),
  ('bedivere.nav.conformity_integrity', 'pt-PT', 'Integridade e auditoria', 'system', 'system');
