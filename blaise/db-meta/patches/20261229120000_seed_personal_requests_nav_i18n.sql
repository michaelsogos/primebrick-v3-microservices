-- Seed i18n for the P10 personal-requests navigation surface (ordine utente
-- 2026-12-29 "chiudi il giro"): the personal_area group + the requests leaf
-- labels, all seven canonical locales — copy tone-of-voice: what the thing
-- IS for the user, never wire jargon.

INSERT INTO blaise.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('blaise.nav.groups.personal_area', 'en-GB', 'Personal area', 'system', 'system'),
  ('blaise.nav.groups.personal_area', 'en-US', 'Personal area', 'system', 'system'),
  ('blaise.nav.groups.personal_area', 'it-IT', 'Area personale', 'system', 'system'),
  ('blaise.nav.groups.personal_area', 'de-DE', 'Persönlicher Bereich', 'system', 'system'),
  ('blaise.nav.groups.personal_area', 'fr-FR', 'Espace personnel', 'system', 'system'),
  ('blaise.nav.groups.personal_area', 'es-ES', 'Área personal', 'system', 'system'),
  ('blaise.nav.groups.personal_area', 'pt-PT', 'Área pessoal', 'system', 'system'),
  ('blaise.nav.requests_personal', 'en-GB', 'My requests', 'system', 'system'),
  ('blaise.nav.requests_personal', 'en-US', 'My requests', 'system', 'system'),
  ('blaise.nav.requests_personal', 'it-IT', 'Le mie richieste', 'system', 'system'),
  ('blaise.nav.requests_personal', 'de-DE', 'Meine Anfragen', 'system', 'system'),
  ('blaise.nav.requests_personal', 'fr-FR', 'Mes demandes', 'system', 'system'),
  ('blaise.nav.requests_personal', 'es-ES', 'Mis solicitudes', 'system', 'system'),
  ('blaise.nav.requests_personal', 'pt-PT', 'Os meus pedidos', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM blaise.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
