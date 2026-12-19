-- depends_on cascade hint key (bugfix-customer-form-fields-and-bulk-rule,
-- task 4 residual): the dispatcher renders an inline explanation under every
-- cascade-disabled control — the copy is ESSENTIAL product surface
-- (user-ratified 2026-11-30), interpolated with the pivot field's
-- translated label via {field}. Direction ratified in the plan: "Depends on
-- the value selected in {parent field}".

INSERT INTO public.translations (uuid, key, language, value, created_at, created_by, updated_at, updated_by, version)
VALUES
  (uuidv7(), 'app.entity_form.depends_on_hint', 'en-GB', 'Depends on the value selected in {field}', now(), 'migration-depends-on-hint-key', now(), 'migration-depends-on-hint-key', 1),
  (uuidv7(), 'app.entity_form.depends_on_hint', 'en-US', 'Depends on the value selected in {field}', now(), 'migration-depends-on-hint-key', now(), 'migration-depends-on-hint-key', 1),
  (uuidv7(), 'app.entity_form.depends_on_hint', 'it-IT', 'Dipende dal valore selezionato in {field}', now(), 'migration-depends-on-hint-key', now(), 'migration-depends-on-hint-key', 1),
  (uuidv7(), 'app.entity_form.depends_on_hint', 'fr-FR', 'Dépend de la valeur sélectionnée dans {field}', now(), 'migration-depends-on-hint-key', now(), 'migration-depends-on-hint-key', 1),
  (uuidv7(), 'app.entity_form.depends_on_hint', 'es-ES', 'Depende del valor seleccionado en {field}', now(), 'migration-depends-on-hint-key', now(), 'migration-depends-on-hint-key', 1),
  (uuidv7(), 'app.entity_form.depends_on_hint', 'de-DE', 'Hängt vom in {field} ausgewählten Wert ab', now(), 'migration-depends-on-hint-key', now(), 'migration-depends-on-hint-key', 1),
  (uuidv7(), 'app.entity_form.depends_on_hint', 'pt-PT', 'Depende do valor selecionado em {field}', now(), 'migration-depends-on-hint-key', now(), 'migration-depends-on-hint-key', 1);
