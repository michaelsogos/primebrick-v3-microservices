-- bugfix-delete-undo-warning: the bulk delete question drops the embedded
-- undo-warning tail — irreversibility is now carried by the destructive
-- banner (op-driven: purge only), never baked into the question copy.
-- Soft deletes are reversible via restore; the old copy was false for them.

UPDATE public.translations SET value = 'Are you sure you want to delete {count} {entity}?' WHERE key = 'app.common.delete_entities_confirm' AND language = 'en-GB';
UPDATE public.translations SET value = 'Are you sure you want to delete {count} {entity}?' WHERE key = 'app.common.delete_entities_confirm' AND language = 'en-US';
UPDATE public.translations SET value = 'Sei sicuro di voler eliminare {count} {entity}?' WHERE key = 'app.common.delete_entities_confirm' AND language = 'it-IT';
UPDATE public.translations SET value = 'Voulez-vous vraiment supprimer {count} {entity} ?' WHERE key = 'app.common.delete_entities_confirm' AND language = 'fr-FR';
UPDATE public.translations SET value = '¿Seguro que quieres eliminar {count} {entity}?' WHERE key = 'app.common.delete_entities_confirm' AND language = 'es-ES';
UPDATE public.translations SET value = 'Möchten Sie wirklich {count} {entity} löschen?' WHERE key = 'app.common.delete_entities_confirm' AND language = 'de-DE';
UPDATE public.translations SET value = 'Tem a certeza que deseja eliminar {count} {entity}?' WHERE key = 'app.common.delete_entities_confirm' AND language = 'pt-PT';
