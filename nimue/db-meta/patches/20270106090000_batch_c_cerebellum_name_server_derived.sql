-- BATCH C — ai_cerebellum.name is server-owned: derived from assistant_key
-- on every write, never client-authored (plan ai-module-vertical-stream.md;
-- user ratification 2026-12-17: junk rows "sistemale come dovrebbe essere",
-- canonical rule without exceptions app.smart.<assistant_key>.ai.cerebellum_name,
-- json translation key renamed app.smart.json → app.smart.json_config).
--
-- DATA:
-- 1. delete e2e residue rows — test artifacts never live in the real
--    catalog. Dev census 2026-12-17: exactly 2 rows (assistant_key
--    'e2e_1790803871065' and the regex row named 'e2e-gpt2-strict').
--    Hard-delete matches the Batch A2 residue precedent; audit rows are the
--    permanent history log and are NOT touched.
-- 2. normalize every remaining row to the canonical derivation — including
--    the 11 json_config rows whose key moves namespace json → json_config,
--    the 3 guide junk rows, and the translation default row. Idempotent by
--    construction (the predicate excludes already-canonical rows).
--
-- Note: rows whose assistant_key has no translation entry render the raw
-- key in the console exactly as before (translation assistant) — no
-- behavior regression, ratified.

DELETE FROM ai.ai_cerebellum
WHERE assistant_key LIKE 'e2e\_%' OR name = 'e2e-gpt2-strict';

UPDATE ai.ai_cerebellum
SET name = 'app.smart.' || assistant_key || '.ai.cerebellum_name'
WHERE name IS DISTINCT FROM ('app.smart.' || assistant_key || '.ai.cerebellum_name');
