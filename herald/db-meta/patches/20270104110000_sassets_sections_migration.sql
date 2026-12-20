-- S-ASSETS follow-up — the shared header section escaped the first migration:
-- std_header carries the brand logo hardcoded to the marketing-site stopgap.
-- The prova del 9 caught it in the rendered output (the template rows were
-- already clean — composition fragments were not). Same move: the plane
-- variable + the versioned immutable key.

UPDATE herald.email_template_sections
SET mjml_source = replace(mjml_source, 'https://primebrick.dev/logo-mail.png', '{{assets_base_url}}email/v1/logo-mail.png'),
    updated_at = clock_timestamp(),
    updated_by = 'system'
WHERE mjml_source LIKE '%https://primebrick.dev/logo-mail.png%'
  AND deleted_at IS NULL;
