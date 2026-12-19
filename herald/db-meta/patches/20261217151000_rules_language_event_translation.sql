-- S3 — language mode 'event' picker copy (arch-notification-system).
INSERT INTO herald.translations (uuid, key, language, value, created_by, updated_by) VALUES
  (uuidv7(), 'herald.rules.language_event', 'en-GB', 'The language the event carries for the recipient', 's3-event-mode-seed', 's3-event-mode-seed'),
  (uuidv7(), 'herald.rules.language_event', 'it-IT', 'La lingua che l''evento porta per il destinatario', 's3-event-mode-seed', 's3-event-mode-seed')
ON CONFLICT DO NOTHING;
