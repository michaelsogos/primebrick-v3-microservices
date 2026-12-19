-- ENTITY NAV LABEL CLEANUP (user-ratified 2027-01-02): deletes every `.nav`
-- seed whose value IS exactly the mechanical composition `{prefix} {plural}`
-- for its language — those rows were never authoring, they are artifacts of
-- the retired pattern, and a seed equal to the composed default is illegal
-- redundancy. The deletion is exact-match by construction: any row that
-- genuinely drifts (valid authored) fails the match and stays untouched.
-- The deletion-reason companions carry no plural key at all, so they can
-- never match — their authored labels are structurally untouchable here.

DELETE FROM crm.translations t
USING (
  SELECT p.language, p.value AS plural
  FROM crm.translations p
  WHERE p.key LIKE 'crm.entities.%.plural'
) pl
JOIN (
  SELECT language, CASE language
    WHEN 'de-DE' THEN 'Liste' WHEN 'fr-FR' THEN 'Liste'
    WHEN 'it-IT' THEN 'Lista' WHEN 'es-ES' THEN 'Lista'
    WHEN 'pt-PT' THEN 'Lista' ELSE 'List' END AS prefix
  FROM (SELECT DISTINCT language FROM crm.translations) x
) pf ON pf.language = pl.language
WHERE t.key LIKE 'crm.%.nav'
  AND t.language = pl.language
  AND t.value = pf.prefix || ' ' || pl.plural;
