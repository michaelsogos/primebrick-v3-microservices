-- SECURED-FIELD SHIELD TOOLTIP (field-security FLE, M4 slice 3): the
-- shield-lock renders wherever a `@FieldSecured` column is masked on the
-- wire (list cell, card field, detail readonly field). The tooltip copy is
-- the ONLY user-facing text the shield carries — it must explain what the
-- user is looking at, never the mechanism. Doctrine: never a phase 2 —
-- all seven languages in one patch.

INSERT INTO system.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'system.entities.list.secured_field', 'en-GB', 'Protected field — you don''t have permission to view this value.', now(), 'migration-secured-field-shield', now(), 'migration-secured-field-shield', 1),
  (uuidv7(), 'system.entities.list.secured_field', 'en-US', 'Protected field — you don''t have permission to view this value.', now(), 'migration-secured-field-shield', now(), 'migration-secured-field-shield', 1),
  (uuidv7(), 'system.entities.list.secured_field', 'it-IT', 'Campo protetto — non hai il permesso di visualizzare questo valore.', now(), 'migration-secured-field-shield', now(), 'migration-secured-field-shield', 1),
  (uuidv7(), 'system.entities.list.secured_field', 'fr-FR', 'Champ protégé — vous n''êtes pas autorisé à voir cette valeur.', now(), 'migration-secured-field-shield', now(), 'migration-secured-field-shield', 1),
  (uuidv7(), 'system.entities.list.secured_field', 'es-ES', 'Campo protegido — no tienes permiso para ver este valor.', now(), 'migration-secured-field-shield', now(), 'migration-secured-field-shield', 1),
  (uuidv7(), 'system.entities.list.secured_field', 'de-DE', 'Geschütztes Feld — Sie haben keine Berechtigung, diesen Wert anzuzeigen.', now(), 'migration-secured-field-shield', now(), 'migration-secured-field-shield', 1),
  (uuidv7(), 'system.entities.list.secured_field', 'pt-PT', 'Campo protegido — não tem permissão para ver este valor.', now(), 'migration-secured-field-shield', now(), 'migration-secured-field-shield', 1)
ON CONFLICT (key, language) DO NOTHING;
