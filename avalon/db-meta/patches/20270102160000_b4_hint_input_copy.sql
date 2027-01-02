-- wave B4 (ordini verbatim utente 2027-01-02): the mismatch cure hint is an
-- INPUT HINT — "testo 'Il contenuto rilevato del file corrisponde a
-- {format}'" — the detected-content fact in one plain sentence, and the
-- rename dialog description becomes "Puoi rinominare il file o cambiarne
-- il tipo." Never edit a shipped patch — the copy evolution is a new patch
-- UPDATE on the same keys (precedent: b3 cure hint copy).

UPDATE avalon.translations
SET value = 'The detected file content matches {format}', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'en-GB';

UPDATE avalon.translations
SET value = 'The detected file content matches {format}', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'en-US';

UPDATE avalon.translations
SET value = 'Il contenuto rilevato del file corrisponde a {format}', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'it-IT';

UPDATE avalon.translations
SET value = 'Der erkannte Dateiinhalt entspricht {format}', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'de-DE';

UPDATE avalon.translations
SET value = 'Le contenu détecté du fichier correspond à {format}', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'fr-FR';

UPDATE avalon.translations
SET value = 'El contenido detectado del archivo corresponde a {format}', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'es-ES';

UPDATE avalon.translations
SET value = 'O conteúdo detetado do ficheiro corresponde a {format}', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_cure_hint' AND language = 'pt-PT';

UPDATE avalon.translations
SET value = 'You can rename the file or change its type.', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_dialog_description' AND language = 'en-GB';

UPDATE avalon.translations
SET value = 'You can rename the file or change its type.', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_dialog_description' AND language = 'en-US';

UPDATE avalon.translations
SET value = 'Puoi rinominare il file o cambiarne il tipo.', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_dialog_description' AND language = 'it-IT';

UPDATE avalon.translations
SET value = 'Sie können die Datei umbenennen oder ihren Typ ändern.', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_dialog_description' AND language = 'de-DE';

UPDATE avalon.translations
SET value = 'Vous pouvez renommer le fichier ou changer son type.', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_dialog_description' AND language = 'fr-FR';

UPDATE avalon.translations
SET value = 'Puede renombrar el archivo o cambiar su tipo.', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_dialog_description' AND language = 'es-ES';

UPDATE avalon.translations
SET value = 'Pode renomear o ficheiro ou mudar o seu tipo.', updated_by = 'system', updated_at = NOW()
WHERE key = 'avalon.files.rename_dialog_description' AND language = 'pt-PT';
