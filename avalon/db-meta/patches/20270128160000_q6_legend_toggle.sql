-- Q6 collapsible legend (user ratification 2026-12-28 — "opzione B"): the
-- quota legend collapses behind a small toggle, zero occupation at rest.
-- The toggle is icon-only — the aria-label is the copy, tone-of-voice rule:
-- what it does for the user, never wire names.

INSERT INTO avalon.translations (key, language, value, created_by, updated_by)
VALUES
  ('avalon.files.quota.legend_toggle', 'en-GB', 'Show or hide the storage usage details', 'system', 'system'),
  ('avalon.files.quota.legend_toggle', 'it-IT', 'Mostra o nascondi il dettaglio dello spazio usato', 'system', 'system')
ON CONFLICT DO NOTHING;
