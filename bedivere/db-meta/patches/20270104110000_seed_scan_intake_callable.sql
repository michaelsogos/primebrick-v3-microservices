-- Seed the scan-intake callable i18n (M-DP.4, feature-privacy-b3b4-foundations):
-- bedivere.scan.intake is the machine-lane callable every scan trigger on
-- chancellor forwards entity events into. Namespace follows the
-- translationKeyNs rule: bedivere.* keys live in bedivere.translations.
-- English + Italian seeded; other locales BE-managed at runtime.

INSERT INTO bedivere.translations (key, language, value, created_by, updated_by)
VALUES
  ('bedivere.callable.scan_intake.label', 'en-GB', 'Privacy scan intake', 'system', 'system'),
  ('bedivere.callable.scan_intake.desc', 'en-GB', 'Receives entity write events forwarded by the scan triggers and content-scans the changed columns against the data-protection vocabulary: graduated sampling, typed anomaly emission, never copies user values.', 'system', 'system'),
  ('bedivere.callable.scan_intake.label', 'it-IT', 'Intake scansione privacy', 'system', 'system'),
  ('bedivere.callable.scan_intake.desc', 'it-IT', 'Riceve gli eventi di scrittura entità inoltrati dai trigger di scan e analizza il contenuto delle colonne cambiate contro il vocabolario data-protection: campionamento graduato, emissione anomalie tipate, mai copie dei valori utente.', 'system', 'system')
ON CONFLICT DO NOTHING;
