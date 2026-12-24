-- BATCH A2 — dtype is mandatory variant identity; the webllm era is removed
-- (corrective lane over Batch A — plan ai-module-vertical-stream.md; user
-- ratification 2026-12-17: "dtype non può essere null e non può essere
-- affogato nel name"; webllm tombstones "via tutto, deprecato"; webllm
-- removed from the engine enum).
--
-- DATA (before constraints — NOT NULL validates tombstones too):
-- 1. purge webllm rows from ai_models: the engine is deprecated and removed
--    from the write contract — every webllm row is legacy by definition.
--    Dev census 2026-12-17: exactly the 26 soft-deleted era tombstones, zero
--    alive. Audit rows are the permanent history log and are NOT touched.
-- 2. delete cerebellum rows with NULL dtype: a binding without dtype cannot
--    identify its catalog variant — corrupt under the contract. Dev census:
--    exactly 2 rows, both e2e fixture residue of 2026-10-19. Hard-delete is
--    required — soft-deletion cannot satisfy the NOT NULL constraint.
--
-- SCHEMA:
-- 3. dtype SET NOT NULL on ai_models and ai_cerebellum — the pair
--    (model_id, dtype) IS the variant identity, dtype is never NULL and never
--    encoded inside model_id.
-- 4. ai_models.engine_type DEFAULT 'webllm' → 'onnx' — the only engine left.
--
-- Note: the Batch A NULLS NOT DISTINCT flag on ai_models_model_id_dtype_uq
-- stays in place — with dtype NOT NULL it is inert by construction, and
-- removing it would churn the index for zero behavioral gain.

DELETE FROM ai.ai_models WHERE engine_type = 'webllm';
DELETE FROM ai.ai_cerebellum WHERE dtype IS NULL;

ALTER TABLE ai.ai_models ALTER COLUMN dtype SET NOT NULL;
ALTER TABLE ai.ai_cerebellum ALTER COLUMN dtype SET NOT NULL;
ALTER TABLE ai.ai_models ALTER COLUMN engine_type SET DEFAULT 'onnx';
