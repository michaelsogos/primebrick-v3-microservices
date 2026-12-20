-- Primebrick: feedback feature erasure (Batch D3, ratified 2026-12-18).
-- The thumbs-up/down feature never had a requirement or a consumer: no
-- admin surface was ever built, no training loop exists to feed (the model
-- is external and deployer-chosen), and the data boundary stays inside the
-- deployer's system — the rows justified nothing. The feature is cancelled
-- entirely: routes, service, entity, UI and now the table. Industry thumbs
-- exist to feed vendor-side RLHF — structurally absent here.
--
-- The table dies with the feature — no orphan data structures. The delete
-- cascade in conversations.service already dropped its feedback leg in the
-- same commit series, so no code path references the table after boot.

DROP TABLE IF EXISTS ai.ai_feedback;
