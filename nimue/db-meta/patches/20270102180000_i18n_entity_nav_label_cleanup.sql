-- ENTITY NAV LABEL CLEANUP (user-ratified 2027-01-02): same exact-match rule
-- as the crm wave — deletes `.nav` seeds that ARE the mechanical composition
-- `{prefix} {plural}`, never authoring. Drifting seeds fail the match → stay.

DELETE FROM ai.translations t
USING (
  SELECT p.language, p.value AS plural
  FROM ai.translations p
  WHERE p.key LIKE 'ai.entities.%.plural'
) pl
JOIN (
  SELECT language, CASE language
    WHEN 'de-DE' THEN 'Liste' WHEN 'fr-FR' THEN 'Liste'
    WHEN 'it-IT' THEN 'Lista' WHEN 'es-ES' THEN 'Lista'
    WHEN 'pt-PT' THEN 'Lista' ELSE 'List' END AS prefix
  FROM (SELECT DISTINCT language FROM ai.translations) x
) pf ON pf.language = pl.language
WHERE t.key LIKE 'ai.%.nav'
  AND t.language = pl.language
  AND t.value = pf.prefix || ' ' || pl.plural;
