-- Validation kmsg keys for the write-once / datetime-IANA pair contract
-- (arch-ianaof-write-once-datetime-widget, task 9): the core predicate
-- emits `app.common.validation.write_once` when a write touches a frozen
-- write-once column and `app.common.validation.incomplete_pair` when a
-- write carries only one half of the datetime/time-zone pair — both are
-- meta-derived invariants, the copy explains the rule to the user.

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'app.common.validation.write_once', 'en-GB', 'This value is set once and cannot be changed', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1),
  (uuidv7(), 'app.common.validation.write_once', 'en-US', 'This value is set once and cannot be changed', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1),
  (uuidv7(), 'app.common.validation.write_once', 'it-IT', 'Questo valore si imposta una sola volta e non può essere modificato', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1),
  (uuidv7(), 'app.common.validation.write_once', 'fr-FR', 'Cette valeur se définit une seule fois et ne peut pas être modifiée', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1),
  (uuidv7(), 'app.common.validation.write_once', 'es-ES', 'Este valor se define una sola vez y no se puede modificar', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1),
  (uuidv7(), 'app.common.validation.write_once', 'de-DE', 'Dieser Wert wird einmalig festgelegt und kann nicht geändert werden', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1),
  (uuidv7(), 'app.common.validation.write_once', 'pt-PT', 'Este valor define-se uma única vez e não pode ser alterado', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1),

  (uuidv7(), 'app.common.validation.incomplete_pair', 'en-GB', 'Date/time and time zone go together — enter both or neither', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1),
  (uuidv7(), 'app.common.validation.incomplete_pair', 'en-US', 'Date/time and time zone go together — enter both or neither', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1),
  (uuidv7(), 'app.common.validation.incomplete_pair', 'it-IT', 'Data/ora e fuso orario vanno insieme — inseriscili entrambi o nessuno dei due', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1),
  (uuidv7(), 'app.common.validation.incomplete_pair', 'fr-FR', 'La date/heure et le fuseau horaire vont ensemble — saisissez les deux ou aucun', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1),
  (uuidv7(), 'app.common.validation.incomplete_pair', 'es-ES', 'La fecha/hora y la zona horaria van juntas — introduce ambas o ninguna', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1),
  (uuidv7(), 'app.common.validation.incomplete_pair', 'de-DE', 'Datum/Uhrzeit und Zeitzone gehören zusammen — geben Sie beide oder keines an', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1),
  (uuidv7(), 'app.common.validation.incomplete_pair', 'pt-PT', 'A data/hora e o fuso horário andam juntos — introduza ambos ou nenhum', now(), 'migration-write-once-pair-keys', now(), 'migration-write-once-pair-keys', 1);
