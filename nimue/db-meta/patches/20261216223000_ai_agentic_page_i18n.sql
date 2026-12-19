-- Primebrick: i18n for the agentic assistant page (/system/ai/assistant) —
-- L0 skeleton of the full-page agentic conversation system (Part AE).
-- Keys cover the nav leaf, page chrome, the two layout states and the
-- sessions overlay; panel chrome keys follow when L1 vendors the AI
-- Elements conversational components.

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.nav.assistant', 'en-GB', 'Assistant', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.nav.assistant', 'en-US', 'Assistant', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.nav.assistant', 'it-IT', 'Assistente', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.nav.assistant', 'de-DE', 'Assistent', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.nav.assistant', 'es-ES', 'Asistente', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.nav.assistant', 'fr-FR', 'Assistant', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.nav.assistant', 'pt-PT', 'Assistente', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.title', 'en-GB', 'AI Assistant', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.title', 'en-US', 'AI Assistant', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.title', 'it-IT', 'Assistente AI', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.title', 'de-DE', 'KI-Assistent', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.title', 'es-ES', 'Asistente de IA', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.title', 'fr-FR', 'Assistant IA', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.title', 'pt-PT', 'Assistente de IA', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.description', 'en-GB', 'Chat with the assistant across sessions it remembers — and when words are not enough, it builds tables, forms and previews on a canvas beside the conversation.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.description', 'en-US', 'Chat with the assistant across sessions it remembers — and when words are not enough, it builds tables, forms and previews on a canvas beside the conversation.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.description', 'it-IT', 'Chatta con l''assistente in sessioni che ricorda — e quando le parole non bastano, costruisce tabelle, moduli e anteprime su una lavagna accanto alla conversazione.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.description', 'de-DE', 'Chatten Sie mit dem Assistenten in Sitzungen, die er sich merkt — und wenn Worte nicht reichen, baut er Tabellen, Formulare und Vorschauen auf einer Arbeitsfläche neben dem Gespräch.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.description', 'es-ES', 'Chatea con el asistente en sesiones que recuerda — y cuando las palabras no bastan, construye tablas, formularios y vistas previas en un lienzo junto a la conversación.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.description', 'fr-FR', 'Discutez avec l''assistant dans des sessions dont il se souvient — et quand les mots ne suffisent pas, il construit tableaux, formulaires et aperçus sur un canevas à côté de la conversation.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.description', 'pt-PT', 'Converse com o assistente em sessões que ele memoriza — e quando as palavras não bastam, ele constrói tabelas, formulários e pré-visualizações num quadro ao lado da conversa.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.sessions.title', 'en-GB', 'Sessions', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.title', 'en-US', 'Sessions', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.title', 'it-IT', 'Sessioni', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.title', 'de-DE', 'Sitzungen', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.title', 'es-ES', 'Sesiones', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.title', 'fr-FR', 'Sessions', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.title', 'pt-PT', 'Sessões', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.sessions.empty', 'en-GB', 'No conversations yet — start chatting and they will be kept here, ready to resume.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.empty', 'en-US', 'No conversations yet — start chatting and they will be kept here, ready to resume.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.empty', 'it-IT', 'Ancora nessuna conversazione — inizia a chattare e le troverai qui, pronte per essere riprese.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.empty', 'de-DE', 'Noch keine Unterhaltungen — fangen Sie an zu chatten, sie werden hier bereit zur Fortsetzung aufbewahrt.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.empty', 'es-ES', 'Aún no hay conversaciones — empieza a chatear y se guardarán aquí, listas para retomar.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.empty', 'fr-FR', 'Pas encore de conversations — commencez à discuter et elles seront conservées ici, prêtes à reprendre.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.empty', 'pt-PT', 'Ainda sem conversas — comece a conversar e elas ficarão guardadas aqui, prontas para retomar.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.chat.empty', 'en-GB', 'Ask anything — the assistant answers here and can act on the product for you.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.empty', 'en-US', 'Ask anything — the assistant answers here and can act on the product for you.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.empty', 'it-IT', 'Chiedi quello che vuoi — l''assistente risponde qui e può agire sul prodotto per te.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.empty', 'de-DE', 'Fragen Sie, was Sie möchten — der Assistent antwortet hier und kann im Produkt für Sie handeln.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.empty', 'es-ES', 'Pregunta lo que quieras — el asistente responde aquí y puede actuar en el producto por ti.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.empty', 'fr-FR', 'Demandez ce que vous voulez — l''assistant répond ici et peut agir sur le produit pour vous.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.chat.empty', 'pt-PT', 'Pergunte o que quiser — o assistente responde aqui e pode agir no produto por si.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.lavagna.empty', 'en-GB', 'When the assistant needs to show you something — a table, a form, a preview — it builds it here.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.empty', 'en-US', 'When the assistant needs to show you something — a table, a form, a preview — it builds it here.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.empty', 'it-IT', 'Quando l''assistente deve mostrarti qualcosa — una tabella, un modulo, un''anteprima — lo costruisce qui.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.empty', 'de-DE', 'Wenn der Assistent Ihnen etwas zeigen muss — eine Tabelle, ein Formular, eine Vorschau — baut er es hier.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.empty', 'es-ES', 'Cuando el asistente necesita mostrarte algo — una tabla, un formulario, una vista previa — lo construye aquí.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.empty', 'fr-FR', 'Quand l''assistant doit vous montrer quelque chose — un tableau, un formulaire, un aperçu — il le construit ici.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.empty', 'pt-PT', 'Quando o assistente precisa de lhe mostrar algo — uma tabela, um formulário, uma pré-visualização — constrói-o aqui.', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.lavagna.open', 'en-GB', 'Open canvas', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.open', 'en-US', 'Open canvas', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.open', 'it-IT', 'Apri lavagna', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.open', 'de-DE', 'Arbeitsfläche öffnen', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.open', 'es-ES', 'Abrir lienzo', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.open', 'fr-FR', 'Ouvrir le canevas', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.open', 'pt-PT', 'Abrir quadro', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.lavagna.close', 'en-GB', 'Close canvas', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.close', 'en-US', 'Close canvas', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.close', 'it-IT', 'Chiudi lavagna', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.close', 'de-DE', 'Arbeitsfläche schließen', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.close', 'es-ES', 'Cerrar lienzo', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.close', 'fr-FR', 'Fermer le canevas', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.lavagna.close', 'pt-PT', 'Fechar quadro', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1);

INSERT INTO ai.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'ai.assistant.sessions.show', 'en-GB', 'Show sessions', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.show', 'en-US', 'Show sessions', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.show', 'it-IT', 'Mostra sessioni', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.show', 'de-DE', 'Sitzungen anzeigen', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.show', 'es-ES', 'Mostrar sesiones', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.show', 'fr-FR', 'Afficher les sessions', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1),
  (uuidv7(), 'ai.assistant.sessions.show', 'pt-PT', 'Mostrar sessões', now(), 'migration-agentic-page', now(), 'migration-agentic-page', 1);


