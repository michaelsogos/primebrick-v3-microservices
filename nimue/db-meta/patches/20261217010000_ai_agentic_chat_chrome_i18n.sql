-- Primebrick: i18n for the agentic chat chrome (L1.a — AI Elements vendored
-- composer + conversation). Keys cover the conversation empty state and the
-- composer placeholder; visible copy follows the tone-of-voice doctrine —
-- benefit-oriented, no implementation jargon.

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.chat.empty.title', 'en-GB', 'The conversation starts here', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.empty.title', 'en-US', 'The conversation starts here', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.empty.title', 'it-IT', 'La conversazione inizia qui', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.empty.title', 'de-DE', 'Die Unterhaltung beginnt hier', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.empty.title', 'es-ES', 'La conversación empieza aquí', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.empty.title', 'fr-FR', 'La conversation commence ici', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.empty.title', 'pt-PT', 'A conversa começa aqui', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.chat.composer.placeholder', 'en-GB', 'Type your message…', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.composer.placeholder', 'en-US', 'Type your message…', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.composer.placeholder', 'it-IT', 'Scrivi il tuo messaggio…', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.composer.placeholder', 'de-DE', 'Schreiben Sie Ihre Nachricht…', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.composer.placeholder', 'es-ES', 'Escribe tu mensaje…', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.composer.placeholder', 'fr-FR', 'Écrivez votre message…', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.composer.placeholder', 'pt-PT', 'Escreva a sua mensagem…', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1);
