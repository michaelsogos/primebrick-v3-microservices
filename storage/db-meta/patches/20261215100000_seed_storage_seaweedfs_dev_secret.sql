-- Dev-stack correction: the seaweedfs secret is an EXTERNAL system credential
-- (it must match infra/seaweedfs-conf/s3-config.json), not a service-internal
-- rotatable secret. Seeds are immutable once applied — this incremental patch
-- sets the dev value on top of the placeholder seeded in 20261116900000.
-- Production deployments overwrite via the admin config surface.
UPDATE "storage"."config_entries"
SET "value" = 'primebrick_dev_s3_secret_change_me_in_production', "updated_by" = 'system'
WHERE "key" = 'seaweedfs_secret_key';
