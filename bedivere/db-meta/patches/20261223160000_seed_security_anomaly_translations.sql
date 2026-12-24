-- Seed security_anomaly entity translations — label keys the entity meta
-- declares (entities_ns "bedivere"). English seeded; other locales BE-managed.

INSERT INTO bedivere.translations (key, language, value, created_by, updated_by)
VALUES
  ('bedivere.entities.security_anomaly.singular', 'en-GB', 'Security anomaly', 'system', 'system'),
  ('bedivere.entities.security_anomaly.plural', 'en-GB', 'Security anomalies', 'system', 'system'),
  ('bedivere.entities.security_anomaly.fields.anomaly_type', 'en-GB', 'Type', 'system', 'system'),
  ('bedivere.entities.security_anomaly.fields.severity', 'en-GB', 'Severity', 'system', 'system'),
  ('bedivere.entities.security_anomaly.fields.actor', 'en-GB', 'Actor', 'system', 'system'),
  ('bedivere.entities.security_anomaly.fields.ip', 'en-GB', 'IP address', 'system', 'system'),
  ('bedivere.entities.security_anomaly.fields.subject', 'en-GB', 'Subject', 'system', 'system'),
  ('bedivere.entities.security_anomaly.fields.service_code', 'en-GB', 'Detecting service', 'system', 'system'),
  ('bedivere.entities.security_anomaly.fields.detected_at', 'en-GB', 'Detected at', 'system', 'system')
ON CONFLICT DO NOTHING;
