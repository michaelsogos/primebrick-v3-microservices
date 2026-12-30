-- P12 wave-6 — residui censimento post-ricottura: avalon object explorer + rate-limit security-lane
INSERT INTO bedivere.translations (key, language, value, created_by, updated_by)
SELECT * FROM (VALUES
  ('bedivere.entities.rate_limit_measurement.fields.over_threshold_refs', 'de-DE', 'Akteure über Schwelle', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.over_threshold_refs', 'en-GB', 'Actors over threshold', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.over_threshold_refs', 'en-US', 'Actors over threshold', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.over_threshold_refs', 'es-ES', 'Actores sobre el umbral', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.over_threshold_refs', 'fr-FR', 'Acteurs au-dessus du seuil', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.over_threshold_refs', 'it-IT', 'Attori oltre soglia', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.over_threshold_refs', 'pt-PT', 'Atores acima do limite', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.count_distribution', 'de-DE', 'Anfrageverteilung', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.count_distribution', 'en-GB', 'Request distribution', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.count_distribution', 'en-US', 'Request distribution', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.count_distribution', 'es-ES', 'Distribución de solicitudes', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.count_distribution', 'fr-FR', 'Distribution des requêtes', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.count_distribution', 'it-IT', 'Distribuzione richieste', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.count_distribution', 'pt-PT', 'Distribuição de pedidos', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.evidence', 'de-DE', 'Nachweise', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.evidence', 'en-GB', 'Evidence', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.evidence', 'en-US', 'Evidence', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.evidence', 'es-ES', 'Evidencias', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.evidence', 'fr-FR', 'Preuves', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.evidence', 'it-IT', 'Evidenze', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.evidence', 'pt-PT', 'Evidências', 'system', 'system')
) AS seed(key, language, value, created_by, updated_by)
WHERE NOT EXISTS (
  SELECT 1 FROM bedivere.translations existing
  WHERE existing.key = seed.key AND existing.language = seed.language
);
