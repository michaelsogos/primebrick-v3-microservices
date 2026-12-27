-- LOGIN RATE-LIMIT CONFIG uuidv7 CORRECTION (ratified by user 2026-12-27 — values byte-identical).
-- The 9 rows seeded 2026-12-09 carry uuid v4 literals — measured live consequence: the governed
-- entity write surface rejects even a same-value rewrite (400 "must be a uuid v7 value"), so the
-- brute-force login thresholds are read-only forever through system settings. This correction
-- re-keys the rows to uuidv7 identities copying EVERY other column from the live rows themselves
-- (INSERT...SELECT over a temp snapshot) — values/types/labels/groups byte-identical by
-- construction, never re-typed by hand. uuidv7() is correct generation (PG18 native), no literals.
-- Audit rows regenerated to preserve the trail for the new identities.

CREATE TEMP TABLE _srl_rekey AS
  SELECT uuidv7() AS new_uuid, c.* FROM system.config_entries c
  WHERE c.key IN (
    'security_rate_limit_auth_public_user_points',
    'security_rate_limit_auth_public_user_duration_sec',
    'security_rate_limit_auth_public_user_block_sec',
    'security_rate_limit_auth_public_ip_points',
    'security_rate_limit_auth_public_ip_duration_sec',
    'security_rate_limit_behind_reverse_proxy',
    'security_rate_limit_ip_escalation_reset_sec',
    'security_rate_limit_ip_escalation_steps_sec',
    'security_rate_limit_trusted_proxies'
  );

DELETE FROM system.config_entries WHERE key IN (SELECT key FROM _srl_rekey);

INSERT INTO system.config_entries (uuid, key, value, type, type_config, label_key, description_key, reserved, group_key, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by)
SELECT new_uuid, key, value, type, type_config, label_key, description_key, reserved, group_key, created_at, created_by, updated_at, updated_by, version, deleted_at, deleted_by FROM _srl_rekey;

INSERT INTO system.config_entries_audit (entity_uuid, action, changed_at, changed_by, version, delta, uuid)
SELECT new_uuid, 'INSERT', now(), 'migration-security-rate-limit-login-rekey', version,
  jsonb_build_object(
    'key', jsonb_build_object('new', key),
    'value', jsonb_build_object('new', value),
    'type', jsonb_build_object('new', type),
    'uuid', jsonb_build_object('new', new_uuid::text)
  ),
  uuidv7()
FROM _srl_rekey;

DROP TABLE _srl_rekey;
