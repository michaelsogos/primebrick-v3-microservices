-- Seed bedivere.translations — the conformity-center section nav keys
-- (arch-conformity-center SLICE-A, 2027-01-01). The master leaf
-- bedivere.nav.conformity already exists; the section leaves land with
-- their slice. Copy note: the security leaf is "Postura di sicurezza" —
-- never bare "Sicurezza", which already names the module's operational
-- ELT group in the same sidebar (ambiguity measured in the browser proof).
-- bedivere.nav.conformity_documents is not a sidebar leaf (sections are
-- reached through the master grid) but its key drives breadcrumb/title.

INSERT INTO bedivere.translations (key, language, value, created_by, updated_by)
VALUES
  ('bedivere.nav.conformity_security', 'it-IT', 'Postura di sicurezza', 'system', 'system'),
  ('bedivere.nav.conformity_security', 'en-GB', 'Security posture', 'system', 'system'),
  ('bedivere.nav.conformity_security', 'en-US', 'Security posture', 'system', 'system'),
  ('bedivere.nav.conformity_security', 'de-DE', 'Sicherheitslage', 'system', 'system'),
  ('bedivere.nav.conformity_security', 'es-ES', 'Postura de seguridad', 'system', 'system'),
  ('bedivere.nav.conformity_security', 'fr-FR', 'Posture de sécurité', 'system', 'system'),
  ('bedivere.nav.conformity_security', 'pt-PT', 'Postura de segurança', 'system', 'system'),
  ('bedivere.nav.conformity_documents', 'it-IT', 'Documenti ed evidenze', 'system', 'system'),
  ('bedivere.nav.conformity_documents', 'en-GB', 'Documents and evidence', 'system', 'system'),
  ('bedivere.nav.conformity_documents', 'en-US', 'Documents and evidence', 'system', 'system'),
  ('bedivere.nav.conformity_documents', 'de-DE', 'Dokumente und Nachweise', 'system', 'system'),
  ('bedivere.nav.conformity_documents', 'es-ES', 'Documentos y evidencias', 'system', 'system'),
  ('bedivere.nav.conformity_documents', 'fr-FR', 'Documents et preuves', 'system', 'system'),
  ('bedivere.nav.conformity_documents', 'pt-PT', 'Documentos e evidências', 'system', 'system');
