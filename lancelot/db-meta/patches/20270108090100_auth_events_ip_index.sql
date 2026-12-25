-- auth_events(ip_address, event_at DESC) index (arch-security-detection, task 15).
-- The CREDENTIAL_SPRAYING batch detector scans failures grouped by source ip
-- over the sliding window — without this index every sweep seq-scans the auth
-- audit log. Declared in code on the entity (@Index decorator); this patch is
-- the physical counterpart, in the platform-standard form of every generated
-- index patch (plain CREATE INDEX IF NOT EXISTS — same as the init series).

CREATE INDEX IF NOT EXISTS auth_events_ip_address_event_at_idx ON public.auth_events (ip_address, event_at DESC);
