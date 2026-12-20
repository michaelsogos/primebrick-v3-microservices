-- WRITE-ONLY FIELD SHIELD TOOLTIP (writeMode:"only", arch-object-storage
-- lane): the shield-exclamation-point renders wherever a never-readable
-- column surfaces in the audit version-history — single-state (no grant can
-- ever exist, values never persist in the delta). The tooltip copy is the
-- ONLY user-facing text — it explains what the user is looking at, never
-- the mechanism. All seven languages in one patch, secured_field precedent.

INSERT INTO system.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'system.entities.list.write_only_field', 'en-GB', 'Write-only field — this value can never be displayed, not even to administrators.', now(), 'migration-write-only-field-shield', now(), 'migration-write-only-field-shield', 1),
  (uuidv7(), 'system.entities.list.write_only_field', 'en-US', 'Write-only field — this value can never be displayed, not even to administrators.', now(), 'migration-write-only-field-shield', now(), 'migration-write-only-field-shield', 1),
  (uuidv7(), 'system.entities.list.write_only_field', 'it-IT', 'Campo in sola scrittura — questo valore non può essere visualizzato da nessuno, nemmeno dagli amministratori.', now(), 'migration-write-only-field-shield', now(), 'migration-write-only-field-shield', 1),
  (uuidv7(), 'system.entities.list.write_only_field', 'fr-FR', 'Champ en écriture seule — cette valeur ne peut être affichée par personne, pas même par les administrateurs.', now(), 'migration-write-only-field-shield', now(), 'migration-write-only-field-shield', 1),
  (uuidv7(), 'system.entities.list.write_only_field', 'es-ES', 'Campo de solo escritura — este valor no puede ser visualizado por nadie, ni siquiera por los administradores.', now(), 'migration-write-only-field-shield', now(), 'migration-write-only-field-shield', 1),
  (uuidv7(), 'system.entities.list.write_only_field', 'de-DE', 'Nur-Schreiben-Feld — dieser Wert kann von niemandem eingesehen werden, nicht einmal von Administratoren.', now(), 'migration-write-only-field-shield', now(), 'migration-write-only-field-shield', 1),
  (uuidv7(), 'system.entities.list.write_only_field', 'pt-PT', 'Campo apenas de escrita — este valor nunca pode ser visualizado por ninguém, nem mesmo pelos administradores.', now(), 'migration-write-only-field-shield', now(), 'migration-write-only-field-shield', 1)
ON CONFLICT (key, language) DO NOTHING;
