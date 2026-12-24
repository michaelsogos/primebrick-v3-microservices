-- Nimue rename — service_code config flip ai -> nimue (arch-dynamic-port-fabric
-- R.23). The config row is the brick's identity declaration of record; the SDK
-- asserts it against the deployed artifact at boot (drift = boot failure).
-- Guarded: absent row or already-flipped value no-op — fresh installs replaying
-- history flip exactly once; dev was flipped in the manual one-time surgery.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'nimue') THEN
    UPDATE nimue.config_entries SET value = 'nimue', updated_at = clock_timestamp(), updated_by = 'migration-nimue-rename'
    WHERE key = 'service_code' AND value = 'ai';
  END IF;
END $$;
