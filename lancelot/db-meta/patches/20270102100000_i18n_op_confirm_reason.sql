-- Merged-dialog reason capture i18n (arch-reason-field-binding Part D6):
-- the @ReasonOf merged confirm dialog embeds the required vocabulary
-- combobox — this is its placeholder. Doctrine: never a phase 2 — every
-- key is seeded for all seven languages in the same patch that introduces it.

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'app.common.op_confirm_reason_placeholder', 'en-GB', 'Select the reason…', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1),
  (uuidv7(), 'app.common.op_confirm_reason_placeholder', 'en-US', 'Select the reason…', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1),
  (uuidv7(), 'app.common.op_confirm_reason_placeholder', 'it-IT', 'Seleziona il motivo…', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1),
  (uuidv7(), 'app.common.op_confirm_reason_placeholder', 'fr-FR', 'Sélectionnez le motif…', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1),
  (uuidv7(), 'app.common.op_confirm_reason_placeholder', 'es-ES', 'Seleccione el motivo…', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1),
  (uuidv7(), 'app.common.op_confirm_reason_placeholder', 'de-DE', 'Grund auswählen…', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1),
  (uuidv7(), 'app.common.op_confirm_reason_placeholder', 'pt-PT', 'Selecionar o motivo…', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1)
ON CONFLICT (key, language) DO NOTHING;
