-- Primebrick: agentic assistant naming (L1.NAMING — user decree 2026-12-17).
-- The surface is 1:1 with its nav leaf, so the page H1/tab derive from the
-- leaf label by href (canonical PageHeader fallback) — ONE name, impossible
-- to drift. The leaf key ai.nav.assistant becomes the single source of truth
-- and carries the ratified name in every language; the orphaned route-level
-- override key ai.assistant.title is hard-deleted (dead keys are drift-bait —
-- patches hard-delete retired rows, never soft-delete).

UPDATE ai.translations SET value = 'Agentic Assistant',    updated_at = now(), updated_by = 'migration-agentic-naming', version = version + 1 WHERE deleted_at IS NULL AND key = 'ai.nav.assistant' AND language = 'en-GB';
UPDATE ai.translations SET value = 'Agentic Assistant',    updated_at = now(), updated_by = 'migration-agentic-naming', version = version + 1 WHERE deleted_at IS NULL AND key = 'ai.nav.assistant' AND language = 'en-US';
UPDATE ai.translations SET value = 'Assistente Agentico',  updated_at = now(), updated_by = 'migration-agentic-naming', version = version + 1 WHERE deleted_at IS NULL AND key = 'ai.nav.assistant' AND language = 'it-IT';
UPDATE ai.translations SET value = 'Agentischer Assistent', updated_at = now(), updated_by = 'migration-agentic-naming', version = version + 1 WHERE deleted_at IS NULL AND key = 'ai.nav.assistant' AND language = 'de-DE';
UPDATE ai.translations SET value = 'Asistente agéntico',   updated_at = now(), updated_by = 'migration-agentic-naming', version = version + 1 WHERE deleted_at IS NULL AND key = 'ai.nav.assistant' AND language = 'es-ES';
UPDATE ai.translations SET value = 'Assistant agentique',  updated_at = now(), updated_by = 'migration-agentic-naming', version = version + 1 WHERE deleted_at IS NULL AND key = 'ai.nav.assistant' AND language = 'fr-FR';
UPDATE ai.translations SET value = 'Assistente agêntico',  updated_at = now(), updated_by = 'migration-agentic-naming', version = version + 1 WHERE deleted_at IS NULL AND key = 'ai.nav.assistant' AND language = 'pt-PT';

DELETE FROM ai.translations WHERE key = 'ai.assistant.title';
