-- Primebrick: module display-name refinement — drop "Gateway".
-- "Gestione Gateway Comunicazione" -> "Gestione Comunicazioni"; the same
-- simplification applied to every language for coherence.

UPDATE herald.translations
   SET value = CASE language
                 WHEN 'it-IT' THEN 'Herald'
                 WHEN 'en-GB' THEN 'Herald'
                 WHEN 'en-US' THEN 'Herald'
                 WHEN 'fr-FR' THEN 'Herald'
                 WHEN 'es-ES' THEN 'Herald'
                 WHEN 'de-DE' THEN 'Herald'
                 WHEN 'pt-PT' THEN 'Herald'
               END,
       updated_at = now(),
       updated_by = 'migration-module-name',
       version    = version + 1
 WHERE deleted_at IS NULL
   AND key      = 'herald.module.name'
   AND language IN ('it-IT', 'en-GB', 'en-US', 'fr-FR', 'es-ES', 'de-DE', 'pt-PT');
