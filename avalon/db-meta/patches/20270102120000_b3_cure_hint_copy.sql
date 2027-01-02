-- wave B3 (ordine verbatim utente 2027-01-02): "UNA FRASE! SEMPLICE E
-- CHIARA!" — the mismatch cure hint dies as the long em-dash construction
-- and becomes one short plain sentence: the recognized content fact plus
-- the resolving gesture, zero separators, zero flourishes. Copy doctrine
-- (copy-tone-of-voice.md): what the user reads is the benefit and the act,
-- never machinery. Never edit a shipped patch — the copy correction is a
-- new patch UPDATE on the same keys (precedent: e3a rename patch).

UPDATE avalon.translations
SET value = 'The content is {format}, select the correct extension to resolve', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'en-GB';

UPDATE avalon.translations
SET value = 'The content is {format}, select the correct extension to resolve', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'en-US';

UPDATE avalon.translations
SET value = 'Il contenuto è {format}, seleziona l''estensione corretta per risolvere', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'it-IT';

UPDATE avalon.translations
SET value = 'Der Inhalt ist {format}, wählen Sie die richtige Erweiterung zur Behebung', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'de-DE';

UPDATE avalon.translations
SET value = 'Le contenu est {format}, choisissez la bonne extension pour résoudre', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'fr-FR';

UPDATE avalon.translations
SET value = 'El contenido es {format}, seleccione la extensión correcta para resolver', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'es-ES';

UPDATE avalon.translations
SET value = 'O conteúdo é {format}, selecione a extensão correta para resolver', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'pt-PT';

-- wave B3 dialog anatomy conformity (ordine verbatim utente 2027-01-02):
-- the rename dialog carries the canonical Header anatomy — Title PLUS the
-- description line under it ("il titolo non è un titolo"). Copy doctrine:
-- what the dialog does FOR the user, one plain line.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.files.rename_dialog_description', 'en-GB', 'Change the file name and its extension', 'system', 'system'),
  ('avalon.files.rename_dialog_description', 'en-US', 'Change the file name and its extension', 'system', 'system'),
  ('avalon.files.rename_dialog_description', 'it-IT', 'Cambia il nome del file e la sua estensione', 'system', 'system'),
  ('avalon.files.rename_dialog_description', 'de-DE', 'Ändern Sie den Dateinamen und seine Erweiterung', 'system', 'system'),
  ('avalon.files.rename_dialog_description', 'fr-FR', 'Modifiez le nom du fichier et son extension', 'system', 'system'),
  ('avalon.files.rename_dialog_description', 'es-ES', 'Cambie el nombre del archivo y su extensión', 'system', 'system'),
  ('avalon.files.rename_dialog_description', 'pt-PT', 'Altere o nome do ficheiro e a sua extensão', 'system', 'system')
ON CONFLICT DO NOTHING;
