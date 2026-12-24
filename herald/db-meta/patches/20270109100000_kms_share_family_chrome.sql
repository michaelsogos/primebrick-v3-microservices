-- KMS SHARE EMAIL — template family chrome (user verbatim 2026-12-20 midday,
-- prova del 9): the share email joins the severity-template family anatomy —
-- the red gradient band (.pb-band, solid #dc2626 fallback for dumb clients)
-- crowns the mail, and the red rotation icon sits left of the title at 56px,
-- exactly the user_locked/storage_scan_error pattern. The icon asset is
-- email/v1/rotate-ccw-key-red.png published immutable in avalon. Surgical
-- replace() on the opening section — the body copy is untouched.

UPDATE herald.email_templates SET
  content_mjml = replace(
    content_mjml,
    '<mj-section padding="10px 25px"><mj-column><mj-text font-size="20px" font-weight="bold" color="#1a1a1a">Ti è stato affidato un pezzo di recupero</mj-text>',
    '<mj-section padding="0 25px"><mj-column css-class="pb-band" background-color="#dc2626" padding="0"><mj-text font-size="1px" line-height="6px" padding="0" color="#dc2626">.</mj-text></mj-column></mj-section><mj-section padding="18px 25px 0 25px"><mj-column width="100%" padding="0"><mj-raw><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td width="66" valign="middle" style="vertical-align:middle;"><img src="{{assets_base_url}}email/v1/rotate-ccw-key-red.png" width="56" height="56" alt="" style="display:block;width:56px;height:56px;border:0;" /></td><td valign="middle" style="vertical-align:middle;font-family:Ubuntu,Helvetica,Arial,sans-serif;font-size:20px;font-weight:bold;color:#1a1a1a;line-height:1.3;">Ti è stato affidato un pezzo di recupero</td></tr></table></mj-raw></mj-column></mj-section><mj-section padding="10px 25px"><mj-column>'
  ),
  updated_at = now(),
  updated_by = 'migration-kms-share-family-chrome'
WHERE code = 'kms_ceremony_share' AND language_iso = 'it-IT';

UPDATE herald.email_templates SET
  content_mjml = replace(
    content_mjml,
    '<mj-section padding="10px 25px"><mj-column><mj-text font-size="20px" font-weight="bold" color="#1a1a1a">You have been entrusted with a recovery piece</mj-text>',
    '<mj-section padding="0 25px"><mj-column css-class="pb-band" background-color="#dc2626" padding="0"><mj-text font-size="1px" line-height="6px" padding="0" color="#dc2626">.</mj-text></mj-column></mj-section><mj-section padding="18px 25px 0 25px"><mj-column width="100%" padding="0"><mj-raw><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td width="66" valign="middle" style="vertical-align:middle;"><img src="{{assets_base_url}}email/v1/rotate-ccw-key-red.png" width="56" height="56" alt="" style="display:block;width:56px;height:56px;border:0;" /></td><td valign="middle" style="vertical-align:middle;font-family:Ubuntu,Helvetica,Arial,sans-serif;font-size:20px;font-weight:bold;color:#1a1a1a;line-height:1.3;">You have been entrusted with a recovery piece</td></tr></table></mj-raw></mj-column></mj-section><mj-section padding="10px 25px"><mj-column>'
  ),
  updated_at = now(),
  updated_by = 'migration-kms-share-family-chrome'
WHERE code = 'kms_ceremony_share' AND language_iso = 'en-US';
