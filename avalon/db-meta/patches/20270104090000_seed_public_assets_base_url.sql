-- S-ASSETS — the public-asset plane serving prefix. Runtime config by doctrine
-- (never env): publish_immutable_asset composes serving URLs from this entry.
-- Dev-shape default: the avalon dev endpoint + the anonymous serving route.
-- ADMIN OVERRIDE POINT by design (user ratified 2026-12-19): when the plane is
-- fronted by a CDN/tunnel or the bytes move to an external object store, the
-- admin corrects THIS value — consumers never compose URLs by hand.

INSERT INTO "avalon"."config_entries" ("key", "value", "type", "reserved", "created_by", "updated_by")
VALUES
  ('public_assets_base_url', 'http://localhost:3009/api/v1/actions/serve_public_asset?key=', 'string', false, 'system', 'system')
ON CONFLICT ("key") WHERE deleted_at IS NULL DO NOTHING;
