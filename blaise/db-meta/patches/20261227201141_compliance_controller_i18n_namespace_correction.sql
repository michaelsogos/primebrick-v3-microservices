-- Corrective patch — compliance controller i18n namespace remediation.
-- The original seed (20261224195500, grandfathered by name in
-- i18n_key_ref_exempt — shipped patches are never edited) wrote the
-- label/description key references in the `system` namespace, which module
-- code can never cite (i18n-namespace-segregation). The brick's own
-- delivery seeds establish the correct pattern: brick-namespaced keys
-- (blaise.settings.config.*). This correction rewrites the two rows in
-- place — the config keys themselves (compliance.controller_contact /
-- compliance.dpo_contact) are unchanged, only the i18n references move
-- to the brick namespace.

UPDATE "blaise"."config_entries"
SET "label_key" = 'blaise.settings.config.compliance.controller_contact.label',
    "description_key" = 'blaise.settings.config.compliance.controller_contact.description'
WHERE "key" = 'compliance.controller_contact';

UPDATE "blaise"."config_entries"
SET "label_key" = 'blaise.settings.config.compliance.dpo_contact.label',
    "description_key" = 'blaise.settings.config.compliance.dpo_contact.description'
WHERE "key" = 'compliance.dpo_contact';
