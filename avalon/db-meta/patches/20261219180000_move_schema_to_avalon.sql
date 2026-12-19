-- Avalon rename — schema migration storage -> avalon (arthurian naming ratified
-- 2026-12-19: Avalon, the island of the forge — the byte-custody brick).
--
-- DOCTRINE-COMPLIANT: no shipped patch edited — replaying history, never
-- rewriting (T5 galahad / kay precedent). Fresh installs create schema storage
-- truthfully, then THIS patch moves every object; dev databases renamed
-- manually no-op the move block. DROP without CASCADE fails loud on census gaps.
--
-- FUNCTIONS ARE SPECIAL (no kay precedent — avalon owns 5 trigger functions):
-- ALTER FUNCTION ... SET SCHEMA moves the identity but NOT the body text, and
-- the bodies schema-qualify their table references (storage.namespaces etc).
-- So after the move every function is REDEFINED with the corrected body —
-- unconditionally (CREATE OR REPLACE is idempotent): this covers BOTH the
-- fresh-install move AND the dev manual ALTER SCHEMA RENAME surgery, where
-- the moved functions would otherwise keep dereferencing the dropped schema.

DO $$
DECLARE
  obj record;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'storage') THEN
    CREATE SCHEMA IF NOT EXISTS avalon;
    FOR obj IN SELECT tablename AS name FROM pg_tables WHERE schemaname = 'storage' LOOP
      EXECUTE format('ALTER TABLE storage.%I SET SCHEMA avalon', obj.name);
    END LOOP;
    FOR obj IN SELECT sequencename AS name FROM pg_sequences WHERE schemaname = 'storage' LOOP
      EXECUTE format('ALTER SEQUENCE storage.%I SET SCHEMA avalon', obj.name);
    END LOOP;
    FOR obj IN SELECT proname AS name, oidvectortypes(proargtypes) AS args FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'storage' LOOP
      EXECUTE format('ALTER FUNCTION storage.%I(%s) SET SCHEMA avalon', obj.name, obj.args);
    END LOOP;
    DROP SCHEMA storage;
  END IF;
END $$;

-- Function body corrections — unconditional (idempotent). Bodies are byte-identical
-- to the originals except schema references storage. -> avalon.

CREATE OR REPLACE FUNCTION avalon.storage_public_assets_require_clean()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  version_state text;
BEGIN
  SELECT scan_state INTO version_state FROM avalon.object_versions WHERE uuid = NEW.object_version_uuid;
  IF version_state IS NULL THEN
    RAISE EXCEPTION 'public asset references a missing object version';
  END IF;
  IF version_state <> 'clean' THEN
    RAISE EXCEPTION 'public immutable asset publication requires scan_state clean';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION avalon.objects_match_namespace_tenant()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  namespace_org uuid;
BEGIN
  SELECT org_uuid INTO namespace_org FROM avalon.namespaces WHERE uuid = NEW.namespace_uuid;
  IF namespace_org IS DISTINCT FROM NEW.org_uuid THEN
    RAISE EXCEPTION 'object org_uuid must exactly match namespace org_uuid';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION avalon.object_versions_withdraw_assets_on_non_clean()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.scan_state IS DISTINCT FROM OLD.scan_state AND NEW.scan_state <> 'clean' THEN
    UPDATE avalon.public_assets
    SET status = 'withdrawn', withdrawn_at = clock_timestamp()
    WHERE object_version_uuid = NEW.uuid AND status = 'active';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION avalon.object_versions_immutable_identity()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.object_uuid IS DISTINCT FROM OLD.object_uuid
     OR NEW.version_seq IS DISTINCT FROM OLD.version_seq
     OR NEW.physical_key IS DISTINCT FROM OLD.physical_key
     OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
     OR NEW.sha256 IS DISTINCT FROM OLD.sha256
     OR NEW.mime IS DISTINCT FROM OLD.mime THEN
    RAISE EXCEPTION 'object version byte identity is immutable';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION avalon.storage_quarantine_cases_require_infected()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  version_state text;
BEGIN
  SELECT scan_state INTO version_state FROM avalon.object_versions WHERE uuid = NEW.object_version_uuid;
  IF version_state IS NULL THEN
    RAISE EXCEPTION 'quarantine case references a missing object version';
  END IF;
  IF version_state NOT IN ('infected','error') THEN
    RAISE EXCEPTION 'quarantine case requires scan_state infected or error';
  END IF;
  RETURN NEW;
END;
$function$;
