-- S-ASSETS herald side — two moves in one patch:
--
-- 1. seed avalon_base_url — the peer-endpoint config (same pattern as
--    be_base_url): herald derives assets_base_url from it lazily at first
--    render when the row is absent, and materializes the derivation so the
--    admin SEES what the system decided. Dev-shape default: the avalon dev
--    endpoint. Admin-overridable per deployment by design.
--
-- 2. template migration — the 21 transactional rows (storage_file_quarantined,
--    storage_scan_error, user_locked x 7 languages) drop the marketing-site
--    stopgap URL hardcoded since user_locked v4 and reference the
--    assets_base_url render variable instead. The published asset key is
--    email/v1/shield-red.png — versioned by key, immutable by design.

INSERT INTO herald.config_entries (
  key, value, type, reserved, created_at, created_by, updated_at, updated_by, version
) VALUES (
  'avalon_base_url',
  'http://localhost:3009',
  'string',
  false,
  clock_timestamp(), 'system', clock_timestamp(), 'system', 1
)
ON CONFLICT ("key") WHERE deleted_at IS NULL DO NOTHING;

UPDATE herald.email_templates
SET content_mjml = replace(content_mjml, 'https://primebrick.dev/shield-red.png', '{{assets_base_url}}email/v1/shield-red.png'),
    updated_at = clock_timestamp(),
    updated_by = 'system'
WHERE content_mjml LIKE '%https://primebrick.dev/shield-red.png%'
  AND deleted_at IS NULL;
