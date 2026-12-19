-- Primebrick: i18n for the agentic in-chat confirmation (L1.c). The
-- assistant's tool request never executes itself — this copy is what the
-- user reads when deciding. Tone-of-voice: what the assistant wants to do
-- in user terms, the decision belongs to the user.

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.chat.confirm.title', 'en-GB', 'The assistant asks your permission', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.title', 'en-US', 'The assistant asks your permission', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.title', 'it-IT', 'L''assistente chiede il tuo permesso', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.title', 'de-DE', 'Der Assistent bittet um Ihre Erlaubnis', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.title', 'es-ES', 'El asistente pide tu permiso', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.title', 'fr-FR', 'L''assistant demande votre permission', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.title', 'pt-PT', 'O assistente pede a sua permissão', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.chat.confirm.tool.open_canvas', 'en-GB', 'It wants to open the canvas beside the conversation — the workspace where it can build tables, forms and previews.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.tool.open_canvas', 'en-US', 'It wants to open the canvas beside the conversation — the workspace where it can build tables, forms and previews.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.tool.open_canvas', 'it-IT', 'Vuole aprire la lavagna accanto alla conversazione — lo spazio di lavoro dove può costruire tabelle, moduli e anteprime.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.tool.open_canvas', 'de-DE', 'Es möchte die Arbeitsfläche neben der Unterhaltung öffnen — den Bereich, in dem es Tabellen, Formulare und Vorschauen erstellen kann.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.tool.open_canvas', 'es-ES', 'Quiere abrir el lienzo junto a la conversación — el espacio de trabajo donde puede construir tablas, formularios y vistas previas.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.tool.open_canvas', 'fr-FR', 'Il souhaite ouvrir le tableau à côté de la conversation — l''espace de travail où il peut construire des tableaux, des formulaires et des aperçus.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.tool.open_canvas', 'pt-PT', 'Quer abrir a tela ao lado da conversa — o espaço de trabalho onde pode construir tabelas, formulários e pré-visualizações.', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.chat.confirm.approve', 'en-GB', 'Approve', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.approve', 'en-US', 'Approve', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.approve', 'it-IT', 'Approva', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.approve', 'de-DE', 'Genehmigen', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.approve', 'es-ES', 'Aprobar', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.approve', 'fr-FR', 'Approuver', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.approve', 'pt-PT', 'Aprovar', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.chat.confirm.decline', 'en-GB', 'Decline', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.decline', 'en-US', 'Decline', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.decline', 'it-IT', 'Rifiuta', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.decline', 'de-DE', 'Ablehnen', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.decline', 'es-ES', 'Rechazar', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.decline', 'fr-FR', 'Refuser', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1),
  (uuidv7(), 'ai.assistant.chat.confirm.decline', 'pt-PT', 'Recusar', now(), 'migration-agentic-wire', now(), 'migration-agentic-wire', 1);
