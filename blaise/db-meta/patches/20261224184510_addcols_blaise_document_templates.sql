-- Primebrick: entity → database patch
-- generatedAt: 2026-12-24T18:45:10.485Z

ALTER TABLE "blaise"."document_templates" ADD COLUMN IF NOT EXISTS "assembly" varchar(80);
