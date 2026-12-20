-- S4.3 byte-path core — scan infrastructure + dev scan config reality.
-- Forward-only: never edit shipped patches.

-- L1 hash-reputation store (artifact storage-schema.sql verbatim) — feed-synced
-- threat intelligence hashes; internal scan infrastructure, lookup-only.
CREATE TABLE IF NOT EXISTS storage.threat_intel_hashes (
  sha256 char(64) PRIMARY KEY,
  source text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (sha256 ~ '^[0-9a-f]{64}$')
);

-- max_upload_bytes — contract config entry missing from dev seeds. v1 buffers
-- whole bodies at two hops (BE proxy + service) because the internal signing
-- contract hashes entire bodies; 64 MiB is the honest dev ceiling.
INSERT INTO storage.config_entries (key, value, type, reserved)
SELECT 'max_upload_bytes', '67108864', 'bigint', false
WHERE NOT EXISTS (SELECT 1 FROM storage.config_entries WHERE key = 'max_upload_bytes');

-- Dev reality: no clamd engine exists in the dev stack until S4.5 ships avscan.
-- scan_l3 enabled-but-engineless would strand every upload in pending forever
-- (fail-closed doctrine) — the installer's declaration must reflect reality:
-- L3 disabled in dev, sync gates L1/L2 complete the scan pipeline for now.
UPDATE storage.config_entries SET value = 'false', updated_at = clock_timestamp()
WHERE key = 'scan_l3_clamav_enabled';
