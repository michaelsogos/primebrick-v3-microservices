-- machine_profiles — the machine twin of user_profiles (R3 iam-lane,
-- design ratified 2026-12-29: ai-plans/iam-ory-replaces-casdoor.md
-- "DESIGN R3 DEFINITIVO").
--
-- The api_keys table was a never-completed skeleton (zero rows measured on
-- lane+UAT, generateApiKey never implemented): the row was always meant to
-- BE the machine, not merely hold its key. The rename is the honest semantic
-- — the registry keeps its identity, audit stamps and constraints — while
-- the columns evolve to the typed-credential shape:
--
--   key_hash   → static_key_hash    (the weak webhook credential, hash-only)
--   key_prefix → static_key_prefix  (display prefix of the same)
--   + hydra_client_id               (the strong OAuth credential: binding
--                                    1:1 to the hydra client — the secret
--                                    lives in hydra, never here)
--
-- Zero rows exist — the renames carry no data transformation. Credentials
-- are 1:1 per type per machine; a future HMAC-secret column (Stripe-class
-- webhook signing) extends without redesign.

ALTER TABLE public.api_keys RENAME TO machine_profiles;

ALTER TABLE public.machine_profiles RENAME COLUMN key_hash TO static_key_hash;
ALTER TABLE public.machine_profiles RENAME COLUMN key_prefix TO static_key_prefix;

-- credentials are typed ATTRIBUTES, each optional: a machine may carry the
-- strong OAuth credential only, the weak webhook key only, or both — the
-- not-null constraints inherited from the api_keys shape die here
ALTER TABLE public.machine_profiles ALTER COLUMN static_key_hash DROP NOT NULL;
ALTER TABLE public.machine_profiles ALTER COLUMN static_key_prefix DROP NOT NULL;

ALTER TABLE public.machine_profiles ADD COLUMN IF NOT EXISTS hydra_client_id text;

-- the OAuth binding is 1:1 — one hydra client belongs to at most one machine;
-- multiple NULLs are fine (machines without the strong credential yet)
CREATE UNIQUE INDEX IF NOT EXISTS machine_profiles_hydra_client_id_uq
  ON public.machine_profiles (hydra_client_id);

-- index naming follows the table (cosmetic honesty — postgres does not
-- auto-rename): the unique indexes keep the <table>_<column>_uq convention
ALTER INDEX IF EXISTS api_keys_key_hash_uq RENAME TO machine_profiles_static_key_hash_uq;
ALTER INDEX IF EXISTS api_keys_uuid_uq RENAME TO machine_profiles_uuid_uq;
