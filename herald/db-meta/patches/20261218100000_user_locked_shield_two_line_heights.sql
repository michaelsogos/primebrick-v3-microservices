-- v4 refinement ratified on the real inbox (2026-12-18, user screenshot): the
-- shield icon must span TWO title line-heights — the title wraps to two lines
-- in its column and the small 40px icon left the second line visually naked.
-- 20px font × ~1.4 line-height × 2 lines = 56px display size; the raster is
-- already 192px physical (3x retina covers it). vertical-align middle already
-- centers the pair for both the one-line and two-line cases.

UPDATE herald.email_templates SET
  content_mjml = replace(
    content_mjml,
    '<mj-image src="https://primebrick.dev/shield-red.png" width="40px" height="40px"',
    '<mj-image src="https://primebrick.dev/shield-red.png" width="56px" height="56px"'
  ),
  updated_at = now(),
  updated_by = 'migration-v4-shield-size',
  version = version + 1
WHERE code = 'user_locked' AND deleted_at IS NULL
  AND content_mjml LIKE '%shield-red.png" width="40px"%';
