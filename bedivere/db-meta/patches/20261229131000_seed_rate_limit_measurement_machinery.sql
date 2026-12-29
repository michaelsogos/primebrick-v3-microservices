-- Seed the continuous rate-limit measurement machinery (TASK 26,
-- arch-security-detection-alerting-breach-response frame canonico):
--   1. measurement-tuning config rows in bedivere.config_entries — read
--      FRESH at every sweep by the bedivere.rate_limit_measurement system
--      job; the user owns the tuning afterwards, these are the seeds.
--   2. entity translations for rate_limit_measurement/rate_limit_recommendation
--      (entities_ns "bedivere" — the security console paginetta labels).
--   3. callable i18n for bedivere.rate_limit_measurement — the census
--      label/description in the callables surface. Namespace follows the
--      translationKeyNs rule: bedivere.* keys live in bedivere.translations
--      (avalon storage.callable precedent), never cross-schema.
-- English seeded; other locales BE-managed at runtime — same precedent as
-- every brick translation seed.

-- ═══ 1. measurement tuning — the seeds the job reads fresh per sweep ═══

INSERT INTO "bedivere"."config_entries" ("key", "value", "type", "label_key", "description_key", "reserved", "created_by", "updated_by")
SELECT * FROM (VALUES
  ('rate_limit_measurement_window_hours', '24', 'string', 'system.settings.config.rate_limit.measurement_window_hours.label', 'system.settings.config.rate_limit.measurement_window_hours.description', false, 'system', 'system'),
  ('rate_limit_measurement_margin_factor', '0.5', 'string', 'system.settings.config.rate_limit.measurement_margin_factor.label', 'system.settings.config.rate_limit.measurement_margin_factor.description', false, 'system', 'system'),
  ('rate_limit_recommendation_heartbeat_hours', '168', 'string', 'system.settings.config.rate_limit.recommendation_heartbeat_hours.label', 'system.settings.config.rate_limit.recommendation_heartbeat_hours.description', false, 'system', 'system'),
  ('rate_limit_measurement_min_sweeps', '10', 'string', 'system.settings.config.rate_limit.measurement_min_sweeps.label', 'system.settings.config.rate_limit.measurement_min_sweeps.description', false, 'system', 'system'),
  ('rate_limit_measurement_borderline_factor', '1.5', 'string', 'system.settings.config.rate_limit.measurement_borderline_factor.label', 'system.settings.config.rate_limit.measurement_borderline_factor.description', false, 'system', 'system')
) AS seed(key, value, type, label_key, description_key, reserved, created_by, updated_by)
WHERE NOT EXISTS (SELECT 1 FROM "bedivere"."config_entries" existing WHERE existing."key" = seed.key);

-- ═══ 2. entity translations — the paginetta labels ═══

INSERT INTO bedivere.translations (key, language, value, created_by, updated_by)
VALUES
  ('bedivere.entities.rate_limit_measurement.singular', 'en-GB', 'Rate-limit measurement', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.plural', 'en-GB', 'Rate-limit measurements', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.sweep_at', 'en-GB', 'Measured at', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.traffic_class', 'en-GB', 'Traffic class', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.active_keys', 'en-GB', 'Active keys', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.max_count', 'en-GB', 'Peak consumption', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.over_threshold_keys', 'en-GB', 'Over threshold', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.near_threshold_keys', 'en-GB', 'Near threshold', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.canonical_points', 'en-GB', 'Canonical limit', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.canonical_duration_sec', 'en-GB', 'Window seconds', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.singular', 'it-IT', 'Misurazione rate-limit', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.plural', 'it-IT', 'Misurazioni rate-limit', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.sweep_at', 'it-IT', 'Misurato il', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.traffic_class', 'it-IT', 'Classe di traffico', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.active_keys', 'it-IT', 'Chiavi attive', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.max_count', 'it-IT', 'Consumo di picco', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.over_threshold_keys', 'it-IT', 'Oltre soglia', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.near_threshold_keys', 'it-IT', 'Vicino alla soglia', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.canonical_points', 'it-IT', 'Limite canonico', 'system', 'system'),
  ('bedivere.entities.rate_limit_measurement.fields.canonical_duration_sec', 'it-IT', 'Secondi finestra', 'system', 'system'),

  ('bedivere.entities.rate_limit_recommendation.singular', 'en-GB', 'Rate-limit recommendation', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.plural', 'en-GB', 'Rate-limit recommendations', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.verdict', 'en-GB', 'Verdict', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.period_start', 'en-GB', 'Window start', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.period_end', 'en-GB', 'Window end', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.recommendation_text', 'en-GB', 'Recommendation', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.canonical_points', 'en-GB', 'Canonical limit', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.canonical_duration_sec', 'en-GB', 'Window seconds', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.creation_reason', 'en-GB', 'Created because', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.singular', 'it-IT', 'Raccomandazione rate-limit', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.plural', 'it-IT', 'Raccomandazioni rate-limit', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.verdict', 'it-IT', 'Verdetto', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.period_start', 'it-IT', 'Inizio finestra', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.period_end', 'it-IT', 'Fine finestra', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.recommendation_text', 'it-IT', 'Raccomandazione', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.canonical_points', 'it-IT', 'Limite canonico', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.canonical_duration_sec', 'it-IT', 'Secondi finestra', 'system', 'system'),
  ('bedivere.entities.rate_limit_recommendation.fields.creation_reason', 'it-IT', 'Creata perché', 'system', 'system')
ON CONFLICT DO NOTHING;

-- ═══ 3. callable i18n — the census labels ═══

INSERT INTO bedivere.translations (key, language, value, created_by, updated_by)
VALUES
  ('bedivere.callable.rate_limit_measurement.label', 'en-GB', 'Rate-limit measurement sweep', 'system', 'system'),
  ('bedivere.callable.rate_limit_measurement.label', 'en-US', 'Rate-limit measurement sweep', 'system', 'system'),
  ('bedivere.callable.rate_limit_measurement.label', 'it-IT', 'Misurazione continua del rate-limit', 'system', 'system'),
  ('bedivere.callable.rate_limit_measurement.label', 'de-DE', 'Rate-Limit-Messung', 'system', 'system'),
  ('bedivere.callable.rate_limit_measurement.label', 'es-ES', 'Medición continua del rate-limit', 'system', 'system'),
  ('bedivere.callable.rate_limit_measurement.label', 'fr-FR', 'Mesure continue du rate-limit', 'system', 'system'),
  ('bedivere.callable.rate_limit_measurement.label', 'pt-PT', 'Medição contínua do rate-limit', 'system', 'system'),

  ('bedivere.callable.rate_limit_measurement.desc', 'en-GB', 'Samples the live rate-limit consumption counters, appends one measurement row per sweep, and re-evaluates the recommendation on the trailing window — evidence and suggestion for the admin, never a decision. Never touches traffic. Takes no parameters.', 'system', 'system'),
  ('bedivere.callable.rate_limit_measurement.desc', 'en-US', 'Samples the live rate-limit consumption counters, appends one measurement row per sweep, and re-evaluates the recommendation on the trailing window — evidence and suggestion for the admin, never a decision. Never touches traffic. Takes no parameters.', 'system', 'system'),
  ('bedivere.callable.rate_limit_measurement.desc', 'it-IT', 'Campiona i contatori di consumo rate-limit attivi, aggiunge una riga di misurazione a ogni passata e rivaluta la raccomandazione sulla finestra mobile — evidenza e suggerimento per l''amministratore, mai una decisione. Non tocca mai il traffico. Non richiede parametri.', 'system', 'system'),
  ('bedivere.callable.rate_limit_measurement.desc', 'de-DE', 'Erfasst die aktiven Rate-Limit-Verbrauchszähler, schreibt pro Lauf eine Messzeile und bewertet die Empfehlung im gleitenden Fenster neu — Beleg und Vorschlag für den Administrator, niemals eine Entscheidung. Berührt niemals den Verkehr. Erfordert keine Parameter.', 'system', 'system'),
  ('bedivere.callable.rate_limit_measurement.desc', 'es-ES', 'Muestrea los contadores de consumo de rate-limit activos, añade una fila de medición por pasada y reevalúa la recomendación en la ventana móvil — evidencia y sugerencia para el administrador, nunca una decisión. Nunca toca el tráfico. No requiere parámetros.', 'system', 'system'),
  ('bedivere.callable.rate_limit_measurement.desc', 'fr-FR', 'Échantillonne les compteurs de consommation rate-limit actifs, ajoute une ligne de mesure par passage et réévalue la recommandation sur la fenêtre glissante — preuve et suggestion pour l''administrateur, jamais une décision. Ne touche jamais au trafic. Ne prend aucun paramètre.', 'system', 'system'),
  ('bedivere.callable.rate_limit_measurement.desc', 'pt-PT', 'Amostra os contadores de consumo de rate-limit ativos, adiciona uma linha de medição por passagem e reavalia a recomendação na janela móvel — evidência e sugestão para o administrador, nunca uma decisão. Nunca toca no tráfego. Não requer parâmetros.', 'system', 'system')
ON CONFLICT DO NOTHING;
