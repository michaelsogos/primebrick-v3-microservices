-- W5-R — legacy string-array roles converged to the object shape the login
-- contract consumes (auth-session.service.ts:419-424). Casdoor-era seeds wrote
-- roles as plain string arrays ('["administrators"]'); the object shape carries
-- name/display_name/owner and is what the read path projects — a legacy row
-- otherwise logs in with undefined role names and dead RBAC downstream.
-- Element-wise and idempotent: strings convert, objects pass through untouched,
-- null/empty rows untouched; a second run finds no string element to rewrite.
-- owner comes from the row's own idp_org, mirroring the write path
-- (user.service.ts:668 — {name, display_name: name, owner: idpOrg}).
UPDATE public.user_profiles
SET roles = (
  SELECT jsonb_agg(
    CASE
      WHEN jsonb_typeof(elem) = 'string'
      THEN jsonb_build_object(
        'name', elem #>> '{}',
        'display_name', elem #>> '{}',
        'owner', user_profiles.idp_org
      )
      ELSE elem
    END
    ORDER BY ord
  )
  FROM jsonb_array_elements(roles) WITH ORDINALITY AS t(elem, ord)
)
WHERE jsonb_typeof(roles) = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(roles) e
    WHERE jsonb_typeof(e) = 'string'
  );
