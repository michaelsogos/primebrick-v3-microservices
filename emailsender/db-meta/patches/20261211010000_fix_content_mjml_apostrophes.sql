-- Correct the apostrophe over-escaping shipped in 20261211000000_template_sections_model.sql:
-- the heredoc-authored seed wrote doubled-SQL-escape sequences that landed as literal
-- double apostrophes inside content_mjml (rendered as doesn''t in mail text).
UPDATE "emailsender"."email_templates"
SET content_mjml = replace(content_mjml, '''''', '''')
WHERE content_mjml LIKE '%''%';
