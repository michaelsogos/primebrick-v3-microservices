-- Primebrick: i18n for the sessions panel new-conversation action (L1.d).
-- Copy tone: what the action does for the user, never mechanics.

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.sessions.new', 'en-GB', 'New conversation', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.sessions.new', 'en-US', 'New conversation', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.sessions.new', 'it-IT', 'Nuova conversazione', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.sessions.new', 'de-DE', 'Neue Unterhaltung', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.sessions.new', 'es-ES', 'Nueva conversación', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.sessions.new', 'fr-FR', 'Nouvelle conversation', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.sessions.new', 'pt-PT', 'Nova conversa', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1);
