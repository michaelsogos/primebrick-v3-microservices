-- Avalon rename companion — herald quarantine rules consume the entity-events
-- namespace events.<service_code>.<entity>.> which derives from the emitting
-- brick's service code. Post-rename the avalon brick emits events.avalon.* —
-- existing rows survive the reconcile (it skips present rules by design), so
-- the subscription truth migrates here. Fresh installs seed correctly from
-- the code declaration; this UPDATE no-ops there. Idempotent.

UPDATE "herald"."notification_rules" SET "event_subject" = 'events.avalon.quarantine_case.>', "updated_by" = 'system'
WHERE "event_subject" = 'events.storage.quarantine_case.>' AND deleted_at IS NULL;
