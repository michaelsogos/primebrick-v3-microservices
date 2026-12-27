-- SECURITY MASS-EXPORT DETECTION config row (arch-security-detection-alerting-breach-response, R-D10).
-- The threshold is platform-owned config — never a constant: per-installation
-- tuning exactly like the rate-limit budgets. Rows strictly-above-threshold in
-- a single export stream produce one MASS_EXPORT security_anomaly in bedivere.
-- Hot-reload path: lancelot security-detection-config reads the row, joins it
-- into the config.get reply, microservices' SharedConfig holders refresh on
-- the config.changed broadcast; the SDK chokepoint re-reads it per export.
-- Strictly-observe doctrine (R-D10): the export ALWAYS completes — detection
-- never blocks. Audit row accompanies the seed insert (SQL seeds bypass the
-- DAL — the migration engine requires the explicit trail).

INSERT INTO system.config_entries (uuid, key, value, type, type_config, label_key, description_key, reserved, group_key, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by) VALUES ('6da79a3b-8171-4991-a022-7ed525359b36', 'security_mass_export_threshold', '250', 'bigint', NULL, 'system.settings.config.security.security_mass_export_threshold.label', 'system.settings.config.security.security_mass_export_threshold.description', true, 'security_parameters', '2026-12-24 16:30:00+00', 'migration-security-detection', '2026-12-24 16:30:00+00', 'migration-security-detection', 1, NULL, NULL);
INSERT INTO system.config_entries_audit (entity_uuid, action, changed_at, changed_by, version, delta, uuid) VALUES ('6da79a3b-8171-4991-a022-7ed525359b36', 'INSERT', '2026-12-24 16:30:00+00', 'migration-security-detection', 1, '{"key":{"new":"security_mass_export_threshold"},"type":{"new":"bigint"},"uuid":{"new":"6da79a3b-8171-4991-a022-7ed525359b36"},"value":{"new":"250"},"version":{"new":1},"reserved":{"new":true},"group_key":{"new":"security_parameters"},"label_key":{"new":"system.settings.config.security.security_mass_export_threshold.label"},"description_key":{"new":"system.settings.config.security.security_mass_export_threshold.description"}}'::jsonb, '7f10feda-762b-42da-a06e-a5627eef3830');
