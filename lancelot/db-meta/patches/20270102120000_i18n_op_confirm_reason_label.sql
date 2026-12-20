-- LA DOMANDA TRADOTTA (arch-reason-field-binding 8f): the reason capture in
-- the merged confirm dialog renders as a labeled PrimeField — this is the
-- platform default question label. Dev-authored overrides live in the served
-- facet reason_capture.capture_label_key; this key is the always-valid
-- fallback. Doctrine: never a phase 2 — all seven languages in one patch.

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'app.common.op_confirm_reason_label', 'en-GB', 'Select a reason for this operation', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1),
  (uuidv7(), 'app.common.op_confirm_reason_label', 'en-US', 'Select a reason for this operation', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1),
  (uuidv7(), 'app.common.op_confirm_reason_label', 'it-IT', 'Seleziona un motivo per questa operazione', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1),
  (uuidv7(), 'app.common.op_confirm_reason_label', 'fr-FR', 'Sélectionnez un motif pour cette opération', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1),
  (uuidv7(), 'app.common.op_confirm_reason_label', 'es-ES', 'Seleccione un motivo para esta operación', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1),
  (uuidv7(), 'app.common.op_confirm_reason_label', 'de-DE', 'Wählen Sie einen Grund für diesen Vorgang', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1),
  (uuidv7(), 'app.common.op_confirm_reason_label', 'pt-PT', 'Selecione um motivo para esta operação', now(), 'migration-reason-capture', now(), 'migration-reason-capture', 1)
ON CONFLICT (key, language) DO NOTHING;
