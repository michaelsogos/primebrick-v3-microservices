-- P6 doppia custodia (ratifiche D1-A/D2-A 2026-12-26):
--   document_templates.document_class — closed vocabulary in CODE ('compliance'
--     | null), mai CHECK db: estensione per aggiunta, mai redesign schema.
--     null = documento ordinario single-custody user-drive (invariato).
--   generation_logs.custody_state — il canale loud della custodia lato
--     generazione: null per documenti ordinari; 'emitted' | 'failed' per
--     compliance-class (failed = oversize transport o publish failure —
--     visibile nella superficie generazioni, mai silenzio).

ALTER TABLE "blaise"."document_templates" ADD COLUMN IF NOT EXISTS "document_class" varchar(40);
ALTER TABLE "blaise"."generation_logs" ADD COLUMN IF NOT EXISTS "custody_state" varchar(20);
