-- Audit attribution snapshot (task 9, combo-api-pagination-plan): frozen
-- write-time display_name on audit rows — erasure removes the person, never
-- their operational signature (CGUE C-484/24 + art. 17(3)(b)(e) GDPR).
-- ALTER on the partitioned parent cascades to every partition by construction.
ALTER TABLE crm.account_kinds_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.company_dimensions_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.consent_types_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.contact_types_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.customer_accounts_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.customer_consents_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.customer_contacts_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.customer_link_types_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.customer_links_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.customer_types_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.customers_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.customers_deleted_at_reason_graph_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.customers_deleted_at_reasons_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.legal_forms_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.local_address_types_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.local_addresses_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.marketing_qualifications_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.qualifications_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE crm.sequences_audit ADD COLUMN IF NOT EXISTS changed_by_name text;

-- Backfill: resolved profiles freeze their current display_name; fictitious
-- writers are self-describing. Orphan uuids stay NULL — the read path falls
-- back to the live join for legacy rows.
UPDATE crm.account_kinds_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.account_kinds_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.company_dimensions_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.company_dimensions_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.consent_types_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.consent_types_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.contact_types_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.contact_types_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.customer_accounts_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.customer_accounts_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.customer_consents_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.customer_consents_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.customer_contacts_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.customer_contacts_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.customer_link_types_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.customer_link_types_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.customer_links_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.customer_links_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.customer_types_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.customer_types_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.customers_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.customers_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.customers_deleted_at_reason_graph_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.customers_deleted_at_reason_graph_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.customers_deleted_at_reasons_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.customers_deleted_at_reasons_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.legal_forms_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.legal_forms_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.local_address_types_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.local_address_types_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.local_addresses_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.local_addresses_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.marketing_qualifications_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.marketing_qualifications_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.qualifications_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.qualifications_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
UPDATE crm.sequences_audit a SET changed_by_name = p.display_name FROM public.user_profiles p WHERE a.changed_by_name IS NULL AND a.changed_by ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.uuid::text = a.changed_by;
UPDATE crm.sequences_audit a SET changed_by_name = a.changed_by WHERE a.changed_by_name IS NULL AND a.changed_by !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND a.changed_by <> '';
