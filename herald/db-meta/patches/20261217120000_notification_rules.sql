-- Primebrick: herald S2 — notification rules engine (arch-notification-system).
--
-- `herald.notification_rules` is the rules domain of the notification system:
-- HERALD RULES are the settings that ARM job-handler triggers — enabling a
-- rule materializes a keyed `job_triggers` row (herald.rule.<uuid>), disabling
-- soft-deletes both in the same cascade. Doctrine: enable fields are a design
-- error — the row lifecycle IS the enablement lifecycle, so no enabled column
-- exists here either.
--
-- Shape notes:
--   - `event_subject`  — the census-declared event the rule binds; never a
--     closed CHECK vocabulary: the census grows and the form reads it.
--   - `filter`         — the narrowing predicate tree, same closed grammar as
--     the trigger filter (it IS copied into the armed trigger verbatim).
--   - `channel`        — v1 'email'; the taxonomy stays OPEN for push/in-app
--     (ratified: never close off future channels).
--   - `template_code`  — explicit reference into this service's own template
--     catalog; template and language are ORTHOGONAL rule properties.
--   - `language_mode`  — 'fixed' (use `language`) | 'actor' (the locale of the
--     user whose action fired the event, via the payload_map actor_locale meta).
--     Default fixed/en when unset — never an implicit current-user default.
--   - `recipients`     — 1..N payload_map item entries: const static addresses
--     or paths into the event payload — resolving recipients IS the rule's job.
--   - `variables_map`  — payload_map entries object mapping template variable
--     names onto the event payload.
CREATE TABLE IF NOT EXISTS "herald"."notification_rules" (
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "created_by" text NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "updated_by" text NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "id" bigint generated always as identity NOT NULL,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "name" text,
  "event_subject" text NOT NULL,
  "filter" jsonb,
  "channel" varchar(30) NOT NULL DEFAULT 'email',
  "template_code" varchar(100) NOT NULL,
  "language_mode" varchar(20) NOT NULL DEFAULT 'fixed',
  "language" varchar(10),
  "recipients" jsonb NOT NULL,
  "variables_map" jsonb,
  PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "notification_rules_uuid_uq" ON "herald"."notification_rules" ("uuid");

-- Translations seed — entity surface labels (en-GB/it-IT minimum viable, the
-- remaining languages catch up with the module's normal translation flow).
INSERT INTO herald.translations (uuid, key, language, value, created_by, updated_by) VALUES
  (uuidv7(), 'herald.nav.rules', 'en-GB', 'Notification rules', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.nav.rules', 'it-IT', 'Regole di notifica', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.plural', 'en-GB', 'notification rules', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.plural', 'it-IT', 'regole di notifica', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.singular', 'en-GB', 'notification rule', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.singular', 'it-IT', 'regola di notifica', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.name', 'en-GB', 'Name', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.name', 'it-IT', 'Nome', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.event_subject', 'en-GB', 'When this event happens', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.event_subject', 'it-IT', 'Quando accade questo evento', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.channel', 'en-GB', 'Channel', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.channel', 'it-IT', 'Canale', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.template_code', 'en-GB', 'Template to use', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.template_code', 'it-IT', 'Modello da usare', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.language_mode', 'en-GB', 'Language choice', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.language_mode', 'it-IT', 'Scelta della lingua', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.language', 'en-GB', 'Fixed language', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.language', 'it-IT', 'Lingua fissa', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.recipients', 'en-GB', 'Who receives the notification', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.recipients', 'it-IT', 'Chi riceve la notifica', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.variables_map', 'en-GB', 'Template values', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.variables_map', 'it-IT', 'Valori del modello', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.filter', 'en-GB', 'Only when', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.entities.notification_rule.fields.filter', 'it-IT', 'Solo quando', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.callable.notify.label', 'en-GB', 'Process notification', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.callable.notify.label', 'it-IT', 'Processa notifica', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.callable.notify.desc', 'en-GB', 'Machine-lane intake: renders and dispatches a notification armed by a rule trigger.', 's2-rules-seed', 's2-rules-seed'),
  (uuidv7(), 'herald.callable.notify.desc', 'it-IT', 'Porta macchina: renderizza e spedisce una notifica armata da un trigger di regola.', 's2-rules-seed', 's2-rules-seed')
ON CONFLICT DO NOTHING;
