-- BATCH A — ai variant-identity storage contract alignment (vertical stream lane,
-- plan ai-module-vertical-stream.md).
--
-- 1. ai_models_model_id_dtype_uq gains NULLS NOT DISTINCT: the variant identity
--    (model_id, dtype) must treat NULL dtype members as conflicting — a WebLLM
--    model (quantization encoded in model_id, dtype NULL) must never duplicate
--    in the catalog. Zero data cleanup: census 2026-12-14 proved zero alive
--    NULL-dtype rows and zero duplicate NULL-model_id even among tombstones.
-- 2. ai_cerebellum.dtype width 40 → 20 — aligned with ai_models.dtype (the
--    catalog is the width authority; cerebellum rows reference catalog
--    variants, never wider values). Live max(length(dtype)) = 5 — zero-risk
--    shrink.
--
-- Hand-authored: the schema-diff machinery is blind to both facets —
-- nullsNotDistinct is never captured in build-database-snapshot
-- (pg_index.indnullsnotdistinct not selected) nor compared in equivIndex, and
-- varchar length is normalized away in comparablePgType. Ledgered anomaly in
-- the plan — drift-gate coverage is a separate platform decision.

ALTER TABLE ai.ai_cerebellum
  ALTER COLUMN dtype TYPE character varying(20);

DROP INDEX ai.ai_models_model_id_dtype_uq;
CREATE UNIQUE INDEX ai_models_model_id_dtype_uq
  ON ai.ai_models USING btree (model_id, dtype) NULLS NOT DISTINCT;
