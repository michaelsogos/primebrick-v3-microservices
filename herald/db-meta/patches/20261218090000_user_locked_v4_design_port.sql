-- Port the ratified user_locked v4 visual design into the seeded template truth.
-- The v4 ("perfetto", 2026-12-12) was ratified as a preview artifact and the plan
-- ordered: copy the structure into the seeded template when implementing — never
-- done until now. This patch is that port, verbatim from render-v4.ts:
--   1. email_html_head config — the brand design-system head (uniform zero-padding
--      grid attributes + the destructive pb-band gradient class), consumed by
--      resolveComposition through compositionStore.configValue.
--   2. user_locked content_mjml — destructive band + shield-lock title row (12/88
--      columns) + the ratified copy body minus the inline title the row now owns.
-- Copy text is UNCHANGED (ratified with the v4 — never re-opened).

INSERT INTO herald.config_entries (
  key, value, type, type_config, label_key, description_key,
  reserved, group_key, created_at, created_by, updated_at, updated_by, version
) VALUES (
  'email_html_head',
  '<mj-attributes><mj-text padding-left="0px" padding-right="0px" /><mj-image padding-left="0px" padding-right="0px" /><mj-divider padding-left="0px" padding-right="0px" /></mj-attributes><mj-style>.pb-band, .pb-band td, .pb-band div { background-image: linear-gradient(90deg, #fb7185 0%, #dc2626 50%, #fb7185 100%) !important; }</mj-style>',
  'text',
  '{}',
  'herald.settings.config.communication.email_html_head.label',
  'herald.settings.config.communication.email_html_head.description',
  true,
  NULL,
  now(), 'migration-v4-design-port', now(), 'migration-v4-design-port', 1
)
ON CONFLICT (key) WHERE deleted_at IS NULL DO NOTHING;

UPDATE herald.email_templates SET
  content_mjml = '<mj-section padding="0 25px"><mj-column css-class="pb-band" background-color="#dc2626" padding="0"><mj-text font-size="1px" line-height="6px" padding="0" color="#dc2626">.</mj-text></mj-column></mj-section><mj-section padding="18px 25px 0 25px"><mj-column width="12%" vertical-align="middle" padding="0"><mj-image src="https://primebrick.dev/shield-red.png" width="40px" height="40px" padding="0" align="left"></mj-image></mj-column><mj-column width="88%" vertical-align="middle" padding="0"><mj-text font-size="20px" font-weight="bold" color="#1a1a1a" padding="0">Account temporarily locked, {{display_name}}</mj-text></mj-column></mj-section><mj-section padding="10px 25px"><mj-column><mj-text font-size="15px" color="#3c4043" line-height="1.6">We detected too many failed sign-in attempts on your Primebrick account. To protect your data, the account has been locked for <strong>{{locked_minutes}} minutes</strong>.</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6">If this was you, wait for the lockout to expire and sign in again — no further action is needed.</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6"><strong>If this was not you</strong>, someone may be trying to access your account. Contact support immediately through the link below — we will help you secure it.</mj-text></mj-column></mj-section>',
  updated_at = now(),
  updated_by = 'migration-v4-design-port',
  version = version + 1
WHERE code = 'user_locked' AND language_iso = 'en-US' AND deleted_at IS NULL;

UPDATE herald.email_templates SET
  content_mjml = '<mj-section padding="0 25px"><mj-column css-class="pb-band" background-color="#dc2626" padding="0"><mj-text font-size="1px" line-height="6px" padding="0" color="#dc2626">.</mj-text></mj-column></mj-section><mj-section padding="18px 25px 0 25px"><mj-column width="12%" vertical-align="middle" padding="0"><mj-image src="https://primebrick.dev/shield-red.png" width="40px" height="40px" padding="0" align="left"></mj-image></mj-column><mj-column width="88%" vertical-align="middle" padding="0"><mj-text font-size="20px" font-weight="bold" color="#1a1a1a" padding="0">Account temporaneamente bloccato, {{display_name}}</mj-text></mj-column></mj-section><mj-section padding="10px 25px"><mj-column><mj-text font-size="15px" color="#3c4043" line-height="1.6">Abbiamo rilevato troppi tentativi di accesso falliti sul tuo account Primebrick. Per proteggere i tuoi dati, l''account è stato bloccato per <strong>{{locked_minutes}} minuti</strong>.</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6">Se sei stato tu, attendi la fine del blocco e accedi di nuovo — non serve altro.</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6"><strong>Se non sei stato tu</strong>, qualcuno potrebbe stare cercando di accedere al tuo account. Contatta subito il supporto tramite il link qui sotto — ti aiuteremo a metterlo in sicurezza.</mj-text></mj-column></mj-section>',
  updated_at = now(),
  updated_by = 'migration-v4-design-port',
  version = version + 1
WHERE code = 'user_locked' AND language_iso = 'it-IT' AND deleted_at IS NULL;
