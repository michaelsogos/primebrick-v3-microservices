-- Audit attribution snapshot (task 9, combo-api-pagination-plan): frozen
-- write-time display_name on audit rows — erasure removes the person, never
-- their operational signature (CGUE C-484/24 + art. 17(3)(b)(e) GDPR).
-- ALTER on the partitioned parent cascades to every partition by construction.
ALTER TABLE public.organizations_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE public.role_mappings_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE public.user_profiles_audit ADD COLUMN IF NOT EXISTS changed_by_name text;

-- Backfill: resolved profiles freeze their current display_name; fictitious
-- writers are self-describing. Orphan uuids stay NULL — the read path falls
-- back to the live join for legacy rows.
UPDATE public.organizations_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE public.organizations_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE public.role_mappings_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE public.role_mappings_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE public.user_profiles_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE public.user_profiles_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
