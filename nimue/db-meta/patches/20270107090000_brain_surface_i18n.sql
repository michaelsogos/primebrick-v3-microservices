-- Primebrick: i18n for the browser-brain surface (L1-brain). The honest
-- loading/error states of the local brain — copy follows the tone-of-voice
-- doctrine: what is happening in user terms, what the user can expect,
-- never implementation jargon (no "WebGPU", no "VRAM", no model ids).
-- The loading copy carries the first-download truth because silence during
-- a multi-minute download would be indistinguishable from a hang.

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.brain.loading', 'en-GB', 'Preparing the assistant on this computer — the first time it downloads the language model, which can take a few minutes', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.loading', 'en-US', 'Preparing the assistant on this computer — the first time it downloads the language model, which can take a few minutes', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.loading', 'it-IT', 'Sto preparando l''assistente su questo computer — la prima volta scarica il modello linguistico e può richiedere alcuni minuti', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.loading', 'de-DE', 'Der Assistent wird auf diesem Computer vorbereitet — beim ersten Mal wird das Sprachmodell heruntergeladen, was einige Minuten dauern kann', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.loading', 'es-ES', 'Preparando el asistente en este ordenador: la primera vez descarga el modelo de lenguaje, lo que puede tardar unos minutos', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.loading', 'fr-FR', 'Préparation de l''assistant sur cet ordinateur — la première fois, il télécharge le modèle de langage, ce qui peut prendre quelques minutes', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.loading', 'pt-PT', 'A preparar o assistente neste computador — na primeira vez descarrega o modelo de linguagem, o que pode demorar alguns minutos', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.brain.ready', 'en-GB', 'Ready — the assistant runs on this computer', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.ready', 'en-US', 'Ready — the assistant runs on this computer', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.ready', 'it-IT', 'Pronto — l''assistente gira su questo computer', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.ready', 'de-DE', 'Bereit — der Assistent läuft auf diesem Computer', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.ready', 'es-ES', 'Listo: el asistente se ejecuta en este ordenador', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.ready', 'fr-FR', 'Prêt — l''assistant fonctionne sur cet ordinateur', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.ready', 'pt-PT', 'Pronto — o assistente é executado neste computador', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.brain.error.title', 'en-GB', 'The assistant could not start on this computer', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.error.title', 'en-US', 'The assistant could not start on this computer', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.error.title', 'it-IT', 'L''assistente non è riuscito ad avviarsi su questo computer', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.error.title', 'de-DE', 'Der Assistent konnte auf diesem Computer nicht gestartet werden', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.error.title', 'es-ES', 'El asistente no pudo iniciarse en este ordenador', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.error.title', 'fr-FR', 'L''assistant n''a pas pu démarrer sur cet ordinateur', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.error.title', 'pt-PT', 'O assistente não conseguiu arrancar neste computador', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.brain.error.retry', 'en-GB', 'Try again', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.error.retry', 'en-US', 'Try again', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.error.retry', 'it-IT', 'Riprova', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.error.retry', 'de-DE', 'Erneut versuchen', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.error.retry', 'es-ES', 'Reintentar', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.error.retry', 'fr-FR', 'Réessayer', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1),
  (uuidv7(), 'ai.assistant.brain.error.retry', 'pt-PT', 'Tentar novamente', now(), 'migration-brain-surface', now(), 'migration-brain-surface', 1);
