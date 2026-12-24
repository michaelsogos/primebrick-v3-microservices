-- Seed compliance controller facts (P5 — Art. 30 registry federation).
-- The data-controller contact points are PLATFORM compliance truth the
-- operator declares once; the gdpr-registry template renders them in the
-- Titolare section. Empty by default would render the honest "non
-- dichiarato" state — the seed ships the dev-fabric placeholder so the
-- document structure is exercisable end to end, and the operator replaces
-- the values with the real ones in any real deployment.

INSERT INTO "blaise"."config_entries" ("key", "value", "type", "label_key", "description_key", "reserved", "created_by", "updated_by")
SELECT * FROM (VALUES
  ('compliance.controller_contact', 'privacy@example.org', 'string', 'system.settings.config.compliance.controller_contact.label', 'system.settings.config.compliance.controller_contact.description', false, 'system', 'system'),
  ('compliance.dpo_contact', '', 'string', 'system.settings.config.compliance.dpo_contact.label', 'system.settings.config.compliance.dpo_contact.description', false, 'system', 'system')
) AS seed(key, value, type, label_key, description_key, reserved, created_by, updated_by)
WHERE NOT EXISTS (SELECT 1 FROM "blaise"."config_entries" existing WHERE existing."key" = seed.key);
