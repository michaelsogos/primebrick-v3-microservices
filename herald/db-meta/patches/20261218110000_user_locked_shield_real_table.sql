-- v4 structural correction ratified on the real inbox (2026-12-18, user
-- screenshot): the shield/title pair must be layout-locked side by side in a
-- REAL two-cell table. mjml responsive columns compile to inline-block divs
-- at width:100% that only go side-by-side when the min-width media query
-- applies — narrow reading panes and clients stripping <style> stack them
-- ALWAYS (compiled anatomy verified empirically; only MSO gets real cells via
-- conditional comments). Table cells in one row cannot reflow in any client,
-- media queries or not — the user directive verbatim: "è una mail, non te la
-- puoi giocare con CSS". Typography preserved verbatim (font-family, 20px,
-- bold, #1a1a1a, line-height:1 as compiled today); copy untouched; the 66px
-- icon cell matches the ratified 12%-of-550px geometry.

UPDATE herald.email_templates SET
  content_mjml = replace(
    content_mjml,
    '<mj-section padding="18px 25px 0 25px"><mj-column width="12%" vertical-align="middle" padding="0"><mj-image src="https://primebrick.dev/shield-red.png" width="56px" height="56px" padding="0" align="left"></mj-image></mj-column><mj-column width="88%" vertical-align="middle" padding="0"><mj-text font-size="20px" font-weight="bold" color="#1a1a1a" padding="0">',
    '<mj-section padding="18px 25px 0 25px"><mj-column width="100%" padding="0"><mj-raw><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td width="66" valign="middle" style="vertical-align:middle;"><img src="https://primebrick.dev/shield-red.png" width="56" height="56" alt="" style="display:block;width:56px;height:56px;border:0;" /></td><td valign="middle" style="vertical-align:middle;font-family:Ubuntu,Helvetica,Arial,sans-serif;font-size:20px;font-weight:bold;color:#1a1a1a;line-height:1;">'
  ),
  updated_at = now(),
  updated_by = 'migration-v4-shield-table',
  version = version + 1
WHERE code = 'user_locked' AND deleted_at IS NULL
  AND content_mjml LIKE '%<mj-column width="12%" vertical-align="middle"%';

UPDATE herald.email_templates SET
  content_mjml = replace(
    content_mjml,
    '{{display_name}}</mj-text></mj-column></mj-section>',
    '{{display_name}}</td></tr></table></mj-raw></mj-column></mj-section>'
  ),
  updated_at = now(),
  updated_by = 'migration-v4-shield-table',
  version = version + 1
WHERE code = 'user_locked' AND deleted_at IS NULL
  AND content_mjml LIKE '%{{display_name}}</mj-text></mj-column></mj-section>%'
  AND content_mjml LIKE '%<mj-raw><table role="presentation"%';
