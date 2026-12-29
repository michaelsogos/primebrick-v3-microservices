-- P12 wave-4 — chiavi app.* referenziate dai chunk fe dei moduli.
-- nimue smart cerebellum/regex-cache + app.common.retry + app.errors.load_failed:
-- i chunk le chiamano ma nessuno le aveva mai seedate — raw keys nel selettore
-- modelli AI e negli error boundary.
-- P12 wave-4 — chiavi app.* referenziate dai chunk fe moduli (nimue smart, chancellor errors)
INSERT INTO public.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('app.smart.nimue.cerebellum.title', 'de-DE', 'KI-Modell-Assistent', 'system', 'system'),
  ('app.smart.nimue.cerebellum.title', 'en-GB', 'AI model assistant', 'system', 'system'),
  ('app.smart.nimue.cerebellum.title', 'en-US', 'AI model assistant', 'system', 'system'),
  ('app.smart.nimue.cerebellum.title', 'es-ES', 'Asistente de modelos IA', 'system', 'system'),
  ('app.smart.nimue.cerebellum.title', 'fr-FR', 'Assistant modèles IA', 'system', 'system'),
  ('app.smart.nimue.cerebellum.title', 'it-IT', 'Assistente modelli AI', 'system', 'system'),
  ('app.smart.nimue.cerebellum.title', 'pt-PT', 'Assistente de modelos IA', 'system', 'system'),
  ('app.smart.nimue.cerebellum.recommended', 'de-DE', 'Empfohlen', 'system', 'system'),
  ('app.smart.nimue.cerebellum.recommended', 'en-GB', 'Recommended', 'system', 'system'),
  ('app.smart.nimue.cerebellum.recommended', 'en-US', 'Recommended', 'system', 'system'),
  ('app.smart.nimue.cerebellum.recommended', 'es-ES', 'Recomendado', 'system', 'system'),
  ('app.smart.nimue.cerebellum.recommended', 'fr-FR', 'Recommandé', 'system', 'system'),
  ('app.smart.nimue.cerebellum.recommended', 'it-IT', 'Consigliato', 'system', 'system'),
  ('app.smart.nimue.cerebellum.recommended', 'pt-PT', 'Recomendado', 'system', 'system'),
  ('app.smart.nimue.cerebellum.not_recommended', 'de-DE', 'Nicht empfohlen', 'system', 'system'),
  ('app.smart.nimue.cerebellum.not_recommended', 'en-GB', 'Not recommended', 'system', 'system'),
  ('app.smart.nimue.cerebellum.not_recommended', 'en-US', 'Not recommended', 'system', 'system'),
  ('app.smart.nimue.cerebellum.not_recommended', 'es-ES', 'No recomendado', 'system', 'system'),
  ('app.smart.nimue.cerebellum.not_recommended', 'fr-FR', 'Non recommandé', 'system', 'system'),
  ('app.smart.nimue.cerebellum.not_recommended', 'it-IT', 'Non consigliato', 'system', 'system'),
  ('app.smart.nimue.cerebellum.not_recommended', 'pt-PT', 'Não recomendado', 'system', 'system'),
  ('app.smart.nimue.cerebellum.model_default', 'de-DE', 'Standard', 'system', 'system'),
  ('app.smart.nimue.cerebellum.model_default', 'en-GB', 'Default', 'system', 'system'),
  ('app.smart.nimue.cerebellum.model_default', 'en-US', 'Default', 'system', 'system'),
  ('app.smart.nimue.cerebellum.model_default', 'es-ES', 'Predeterminado', 'system', 'system'),
  ('app.smart.nimue.cerebellum.model_default', 'fr-FR', 'Par défaut', 'system', 'system'),
  ('app.smart.nimue.cerebellum.model_default', 'it-IT', 'Predefinito', 'system', 'system'),
  ('app.smart.nimue.cerebellum.model_default', 'pt-PT', 'Predefinido', 'system', 'system'),
  ('app.smart.regex.nimue.cache.title', 'de-DE', 'Modell-Cache', 'system', 'system'),
  ('app.smart.regex.nimue.cache.title', 'en-GB', 'Model cache', 'system', 'system'),
  ('app.smart.regex.nimue.cache.title', 'en-US', 'Model cache', 'system', 'system'),
  ('app.smart.regex.nimue.cache.title', 'es-ES', 'Caché del modelo', 'system', 'system'),
  ('app.smart.regex.nimue.cache.title', 'fr-FR', 'Cache du modèle', 'system', 'system'),
  ('app.smart.regex.nimue.cache.title', 'it-IT', 'Cache modello', 'system', 'system'),
  ('app.smart.regex.nimue.cache.title', 'pt-PT', 'Cache do modelo', 'system', 'system'),
  ('app.common.retry', 'de-DE', 'Erneut versuchen', 'system', 'system'),
  ('app.common.retry', 'en-GB', 'Retry', 'system', 'system'),
  ('app.common.retry', 'en-US', 'Retry', 'system', 'system'),
  ('app.common.retry', 'es-ES', 'Reintentar', 'system', 'system'),
  ('app.common.retry', 'fr-FR', 'Réessayer', 'system', 'system'),
  ('app.common.retry', 'it-IT', 'Riprova', 'system', 'system'),
  ('app.common.retry', 'pt-PT', 'Tentar novamente', 'system', 'system'),
  ('app.errors.load_failed', 'de-DE', 'Laden fehlgeschlagen', 'system', 'system'),
  ('app.errors.load_failed', 'en-GB', 'Loading failed', 'system', 'system'),
  ('app.errors.load_failed', 'en-US', 'Loading failed', 'system', 'system'),
  ('app.errors.load_failed', 'es-ES', 'Error de carga', 'system', 'system'),
  ('app.errors.load_failed', 'fr-FR', 'Échec du chargement', 'system', 'system'),
  ('app.errors.load_failed', 'it-IT', 'Caricamento non riuscito', 'system', 'system'),
  ('app.errors.load_failed', 'pt-PT', 'Falha ao carregar', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM public.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
