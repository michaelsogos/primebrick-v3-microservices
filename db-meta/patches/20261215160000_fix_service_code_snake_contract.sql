-- Corrective migration: the original seed carried service_code 'py-brick-test'
-- (dash form) which violates the platform service-code contract
-- ^[a-z][a-z0-9_]*$ — the BE rejects registration outright (registry ground
-- truth: zero dashes across all services; job-handler registers as 'job').
-- Never edit shipped patches: corrections are migrations.

UPDATE "py_brick_test"."config_entries"
SET "value" = 'py_brick_test', "updated_by" = 'system'
WHERE "key" = 'service_code';
