-- Audit attribution snapshot: frozen write-time display_name on audit rows
-- — erasure removes the person, never their operational signature (CGUE
-- C-484/24 + art. 17(3)(b)(e) GDPR). Mirrors the fleet pattern (boilerplate
-- 20270102090000): the schema-diff generator does not emit this column
-- (generator gap ledgered in arch-compliance-center-document-generation —
-- the write path inserts it unconditionally, entity-service.ts:647).
-- ALTER on the partitioned parent cascades to every partition by construction.
ALTER TABLE blaise.document_templates_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE blaise.generation_requests_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
ALTER TABLE blaise.generation_logs_audit ADD COLUMN IF NOT EXISTS changed_by_name text;
