-- Primebrick: i18n for the agentic wire failure surface (L1.b). The honest
-- error state when the model runtime cannot answer — copy follows the
-- tone-of-voice doctrine: what happened in user terms, what the user can do,
-- never implementation jargon. The hint makes no persistence claim: some
-- failure classes (network unreachable) may precede it.

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.chat.error.title', 'en-GB', 'The assistant couldn''t answer', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.title', 'en-US', 'The assistant couldn''t answer', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.title', 'it-IT', 'L''assistente non è riuscito a rispondere', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.title', 'de-DE', 'Der Assistent konnte nicht antworten', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.title', 'es-ES', 'El asistente no pudo responder', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.title', 'fr-FR', 'L''assistant n''a pas pu répondre', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.title', 'pt-PT', 'O assistente não conseguiu responder', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.chat.error.hint', 'en-GB', 'Try again in a moment — if the problem continues, the language model service may not be running.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.hint', 'en-US', 'Try again in a moment — if the problem continues, the language model service may not be running.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.hint', 'it-IT', 'Riprova tra un momento — se il problema continua, il servizio del modello linguistico potrebbe non essere attivo.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.hint', 'de-DE', 'Versuchen Sie es gleich erneut — wenn das Problem weiterhin besteht, läuft der Sprachmodell-Dienst möglicherweise nicht.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.hint', 'es-ES', 'Inténtalo de nuevo en un momento — si el problema continúa, es posible que el servicio del modelo de lenguaje no esté en ejecución.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.hint', 'fr-FR', 'Réessayez dans un moment — si le problème persiste, le service du modèle linguistique n''est peut-être pas actif.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.hint', 'pt-PT', 'Tente novamente dentro de momentos — se o problema persistir, o serviço do modelo de linguagem pode não estar em execução.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.chat.error.retry', 'en-GB', 'Try again', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.retry', 'en-US', 'Try again', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.retry', 'it-IT', 'Riprova', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.retry', 'de-DE', 'Erneut versuchen', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.retry', 'es-ES', 'Reintentar', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.retry', 'fr-FR', 'Réessayer', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.error.retry', 'pt-PT', 'Tentar novamente', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1);
