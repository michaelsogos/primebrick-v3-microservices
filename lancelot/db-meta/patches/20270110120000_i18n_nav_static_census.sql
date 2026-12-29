-- P12 — censimento statico chiavi nav: gruppi app + enumerators — namespace shell in public.
-- La prova del 9 utente 2026-12-29 ha mostrato chiavi raw nel sidebar. Lezioni:
-- le chiavi .nav delle rotte entita' (kind list/dict) sono COMPOSTE per costruzione
-- (gate enrollment REDUNDANT_NAV_SEED — mai seedarle); il debito vero era: gruppi/
-- settings senza composizione + input di composizione mancanti (entities.sequence).
-- Spec di gate: scripts/p11-translation-integrity.test.mjs misura M5.

INSERT INTO public.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('app.nav.groups.operational_area', 'en-GB', 'Operations', 'system', 'system'),
  ('app.nav.groups.operational_area', 'en-US', 'Operations', 'system', 'system'),
  ('app.nav.groups.operational_area', 'it-IT', 'Operazioni', 'system', 'system'),
  ('app.nav.groups.operational_area', 'fr-FR', 'Opérations', 'system', 'system'),
  ('app.nav.groups.operational_area', 'es-ES', 'Operaciones', 'system', 'system'),
  ('app.nav.groups.operational_area', 'de-DE', 'Vorgänge', 'system', 'system'),
  ('app.nav.groups.operational_area', 'pt-PT', 'Operações', 'system', 'system'),
  ('app.nav.enumerators', 'en-GB', 'Enumerators', 'system', 'system'),
  ('app.nav.enumerators', 'en-US', 'Enumerators', 'system', 'system'),
  ('app.nav.enumerators', 'it-IT', 'Enumeratori', 'system', 'system'),
  ('app.nav.enumerators', 'fr-FR', 'Énumérateurs', 'system', 'system'),
  ('app.nav.enumerators', 'es-ES', 'Enumeradores', 'system', 'system'),
  ('app.nav.enumerators', 'de-DE', 'Aufzählungen', 'system', 'system'),
  ('app.nav.enumerators', 'pt-PT', 'Enumeradores', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM public.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
