-- Credential UX follow-up — entity display keys in the missing languages
-- (the confirm-question composer renders them at the {entity}/{name} marks)
-- and the rotate confirm copy in canonical mark order.

INSERT INTO storage.translations (key, language, value, created_by, updated_by)
VALUES
  ('storage.entities.s3_credential.singular', 'it-IT', 'Credenziale S3', 'system', 'system'),
  ('storage.entities.s3_credential.singular', 'de-DE', 'S3-Credential', 'system', 'system'),
  ('storage.entities.s3_credential.singular', 'fr-FR', 'Credential S3', 'system', 'system'),
  ('storage.entities.s3_credential.singular', 'es-ES', 'Credencial S3', 'system', 'system'),
  ('storage.entities.s3_credential.singular', 'pt-PT', 'Credencial S3', 'system', 'system'),
  ('storage.entities.s3_credential.plural', 'it-IT', 'Credenziali S3', 'system', 'system'),
  ('storage.entities.s3_credential.plural', 'de-DE', 'S3-Credentials', 'system', 'system'),
  ('storage.entities.s3_credential.plural', 'fr-FR', 'Credentials S3', 'system', 'system'),
  ('storage.entities.s3_credential.plural', 'es-ES', 'Credenciales S3', 'system', 'system'),
  ('storage.entities.s3_credential.plural', 'pt-PT', 'Credenciais S3', 'system', 'system'),
  ('storage.entities.s3_credential.singular_definite', 'en-GB', 'the S3 credential', 'system', 'system'),
  ('storage.entities.s3_credential.singular_definite', 'en-US', 'the S3 credential', 'system', 'system'),
  ('storage.entities.s3_credential.singular_definite', 'it-IT', 'la credenziale S3', 'system', 'system'),
  ('storage.entities.s3_credential.singular_definite', 'de-DE', 'die S3-Credential', 'system', 'system'),
  ('storage.entities.s3_credential.singular_definite', 'fr-FR', 'la credential S3', 'system', 'system'),
  ('storage.entities.s3_credential.singular_definite', 'es-ES', 'la credencial S3', 'system', 'system'),
  ('storage.entities.s3_credential.singular_definite', 'pt-PT', 'a credencial S3', 'system', 'system')
ON CONFLICT DO NOTHING;

UPDATE storage.translations SET value = 'Rotate the secret of {entity} {name}? The current secret stops working immediately — applications using it must be updated with the new one.' WHERE key = 'storage.entities.s3_credential.actions.rotate_confirm' AND language = 'en-GB';
UPDATE storage.translations SET value = 'Rotate the secret of {entity} {name}? The current secret stops working immediately — applications using it must be updated with the new one.' WHERE key = 'storage.entities.s3_credential.actions.rotate_confirm' AND language = 'en-US';
UPDATE storage.translations SET value = 'Ruotare il secret di {entity} {name}? Il secret attuale smette di funzionare immediatamente — le applicazioni che lo usano dovranno essere aggiornate con quello nuovo.' WHERE key = 'storage.entities.s3_credential.actions.rotate_confirm' AND language = 'it-IT';
UPDATE storage.translations SET value = 'Das Secret von {entity} {name} rotieren? Das aktuelle Secret funktioniert sofort nicht mehr — Anwendungen, die es verwenden, müssen mit dem neuen aktualisiert werden.' WHERE key = 'storage.entities.s3_credential.actions.rotate_confirm' AND language = 'de-DE';
UPDATE storage.translations SET value = 'Renouveler le secret de {entity} {name} ? Le secret actuel cesse de fonctionner immédiatement — les applications qui l''utilisent devront être mises à jour avec le nouveau.' WHERE key = 'storage.entities.s3_credential.actions.rotate_confirm' AND language = 'fr-FR';
UPDATE storage.translations SET value = '¿Rotar el secreto de {entity} {name}? El secreto actual deja de funcionar inmediatamente — las aplicaciones que lo usan deberán actualizarse con el nuevo.' WHERE key = 'storage.entities.s3_credential.actions.rotate_confirm' AND language = 'es-ES';
UPDATE storage.translations SET value = 'Rodar o segredo de {entity} {name}? O segredo atual deixa de funcionar imediatamente — as aplicações que o utilizam terão de ser atualizadas com o novo.' WHERE key = 'storage.entities.s3_credential.actions.rotate_confirm' AND language = 'pt-PT';
