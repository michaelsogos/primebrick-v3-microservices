-- Primebrick: template sections model (R2, user-ratified SEC1 2026-12-10).
-- The template IS the content; header/footer are shared reusable fragments
-- referenced by code and resolved lazily at render time. This patch:
--   1. creates emailsender.email_template_sections (kind CHECK — only
--      header|footer can ever exist, wrong-kind refs are impossible by
--      construction);
--   2. evolves email_templates: content_mjml + header/footer refs +
--      text_override (auto-generated text stays the default);
--   3. drops the zombie mjml_source column (never populated in any row —
--      verified empty on the live schema, never read by any code path);
--   4. seeds the shared std_header/std_footer fragments (en-US + it-IT) and
--      converts existing naive-html bodies into content_mjml preserving
--      copy and variables verbatim.
-- body_html/body_text stay until the R3 cutover (expand-contract).
-- pb:no-audit-trail — templates/sections carry no audit trail table by
-- requirement (same pattern as email_templates: columns yes, trail no).

CREATE TABLE IF NOT EXISTS "emailsender"."email_template_sections" (
  "created_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "created_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamptz DEFAULT clock_timestamp() NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "version" int4 DEFAULT 1 NOT NULL,
  "deleted_at" timestamptz,
  "deleted_by" text,
  "uuid" uuid DEFAULT uuidv7() NOT NULL,
  "code" varchar(100) NOT NULL,
  "language_iso" varchar(10) NOT NULL,
  "kind" varchar(10) NOT NULL,
  "mjml_source" text NOT NULL,
  PRIMARY KEY ("uuid"),
  CONSTRAINT "email_template_sections_kind_check" CHECK ("kind" IN ('header', 'footer'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_email_template_sections_code_lang_kind" ON "emailsender"."email_template_sections" ("code", "language_iso", "kind") WHERE deleted_at IS NULL;

ALTER TABLE "emailsender"."email_templates" ADD COLUMN IF NOT EXISTS "content_mjml" text;
ALTER TABLE "emailsender"."email_templates" ADD COLUMN IF NOT EXISTS "header_section_code" varchar(100);
ALTER TABLE "emailsender"."email_templates" ADD COLUMN IF NOT EXISTS "footer_section_code" varchar(100);
ALTER TABLE "emailsender"."email_templates" ADD COLUMN IF NOT EXISTS "text_override" text;
ALTER TABLE "emailsender"."email_templates" DROP COLUMN IF EXISTS "mjml_source";

-- ─── shared fragments: minimal, dark-mode adaptive (no forced backgrounds —
-- gmail dark theme auto-inverts gracefully), logo top-left, footer carries
-- every disclaimer + the pseudonymous support mailto (never plaintext). ───

INSERT INTO "emailsender"."email_template_sections" (code, language_iso, kind, mjml_source) VALUES
('std_header', 'en-US', 'header', '<mj-section padding="20px 25px 10px 25px"><mj-column><mj-image width="140px" src="https://primebrick.dev/logo-mail.png" alt="PrimeBrick" align="left" padding="0"></mj-image></mj-column></mj-section>'),
('std_header', 'it-IT', 'header', '<mj-section padding="20px 25px 10px 25px"><mj-column><mj-image width="140px" src="https://primebrick.dev/logo-mail.png" alt="PrimeBrick" align="left" padding="0"></mj-image></mj-column></mj-section>'),
('std_footer', 'en-US', 'footer', '<mj-section padding="20px 25px"><mj-column><mj-divider border-color="#e0e0e0" border-width="1px" padding="10px 0"></mj-divider><mj-text font-size="12px" color="#5f6368" line-height="1.5" padding="4px 0">PrimeBrick — This is an automated message, please do not reply. You received it because of activity on your Primebrick account.</mj-text><mj-text font-size="12px" color="#5f6368" padding="4px 0">Need help? <a href="mailto:{{support_email}}" style="color:#1a73e8;text-decoration:none">Contact support</a></mj-text></mj-column></mj-section>'),
('std_footer', 'it-IT', 'footer', '<mj-section padding="20px 25px"><mj-column><mj-divider border-color="#e0e0e0" border-width="1px" padding="10px 0"></mj-divider><mj-text font-size="12px" color="#5f6368" line-height="1.5" padding="4px 0">PrimeBrick — Questo è un messaggio automatico, non rispondere. Lo hai ricevuto per attività sul tuo account Primebrick.</mj-text><mj-text font-size="12px" color="#5f6368" padding="4px 0">Serve aiuto? <a href="mailto:{{support_email}}" style="color:#1a73e8;text-decoration:none">Contatta il supporto</a></mj-text></mj-column></mj-section>');

-- ─── content conversion: naive html → content_mjml, copy/variables verbatim ───

UPDATE "emailsender"."email_templates" SET content_mjml = '<mj-section padding="10px 25px"><mj-column><mj-text font-size="20px" font-weight="bold" color="#1a1a1a">Welcome to Primebrick, {{display_name}}!</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6">You have been invited to join Primebrick. Click the link below to set up your account and choose your password:</mj-text><mj-text font-size="15px" padding="10px 0"><a href="{{welcome_link}}" style="color:#1a73e8">Set up my account</a></mj-text><mj-text font-size="13px" color="#5f6368" line-height="1.5">If the button doesn''''t work, copy and paste this link into your browser: {{welcome_link}}</mj-text><mj-text font-size="13px" color="#5f6368" line-height="1.5">This link will expire in 7 days. If you did not expect this invitation, you can safely ignore this email.</mj-text></mj-column></mj-section>',
  header_section_code = 'std_header', footer_section_code = 'std_footer'
WHERE code = 'invitation_welcome' AND language_iso = 'en-US';

UPDATE "emailsender"."email_templates" SET content_mjml = '<mj-section padding="10px 25px"><mj-column><mj-text font-size="20px" font-weight="bold" color="#1a1a1a">Verify your email, {{display_name}}</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6">Use the following 6-digit code to verify your email address:</mj-text><mj-text font-size="32px" font-weight="bold" color="#3b82f6" letter-spacing="8px" align="center" padding="18px 0">{{otp_code}}</mj-text><mj-text font-size="13px" color="#5f6368" line-height="1.5">This code expires in 5 minutes. If you did not request this code, please ignore this email.</mj-text></mj-column></mj-section>',
  header_section_code = 'std_header', footer_section_code = 'std_footer'
WHERE code = 'otp_verification' AND language_iso = 'en-US';

UPDATE "emailsender"."email_templates" SET content_mjml = '<mj-section padding="10px 25px"><mj-column><mj-text font-size="20px" font-weight="bold" color="#1a1a1a">Password set successfully, {{display_name}}</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6">Your Primebrick account password has been set. If this was you, no further action is needed.</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6"><strong>If this was not you</strong>, your account may be compromised. Please contact your administrator immediately:</mj-text><mj-text font-size="15px" padding="6px 0"><a href="{{admin_mailto}}" style="color:#1a73e8">Contact administrator</a></mj-text><mj-text font-size="15px" padding="6px 0"><a href="{{alert_link}}" style="color:#1a73e8">Report unauthorized change</a></mj-text></mj-column></mj-section>',
  header_section_code = 'std_header', footer_section_code = 'std_footer'
WHERE code = 'password_changed' AND language_iso = 'en-US';

UPDATE "emailsender"."email_templates" SET content_mjml = '<mj-section padding="10px 25px"><mj-column><mj-text font-size="20px" font-weight="bold" color="#1a1a1a">Passkey activated, {{display_name}}</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6">A new passkey has been enrolled on your Primebrick account{{#if passkey_label}} ({{passkey_label}}){{/if}}.</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6">If this was you, no further action is needed. <strong>If this was not you</strong>, please contact your administrator immediately:</mj-text><mj-text font-size="15px" padding="6px 0"><a href="{{admin_mailto}}" style="color:#1a73e8">Contact administrator</a></mj-text><mj-text font-size="15px" padding="6px 0"><a href="{{alert_link}}" style="color:#1a73e8">Report unauthorized change</a></mj-text></mj-column></mj-section>',
  header_section_code = 'std_header', footer_section_code = 'std_footer'
WHERE code = 'passkey_activated' AND language_iso = 'en-US';

UPDATE "emailsender"."email_templates" SET content_mjml = '<mj-section padding="10px 25px"><mj-column><mj-text font-size="20px" font-weight="bold" color="#1a1a1a">Passkey removed, {{display_name}}</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6">A passkey has been removed from your Primebrick account{{#if passkey_label}} ({{passkey_label}}){{/if}}.</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6">If this was you, no further action is needed. <strong>If this was not you</strong>, please contact your administrator immediately:</mj-text><mj-text font-size="15px" padding="6px 0"><a href="{{admin_mailto}}" style="color:#1a73e8">Contact administrator</a></mj-text><mj-text font-size="15px" padding="6px 0"><a href="{{alert_link}}" style="color:#1a73e8">Report unauthorized change</a></mj-text></mj-column></mj-section>',
  header_section_code = 'std_header', footer_section_code = 'std_footer'
WHERE code = 'passkey_removed' AND language_iso = 'en-US';

UPDATE "emailsender"."email_templates" SET content_mjml = '<mj-section padding="10px 25px"><mj-column><mj-text font-size="20px" font-weight="bold" color="#1a1a1a">Unauthorized activity alert</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6">A user has reported unauthorized activity on their account:</mj-text><mj-text font-size="14px" color="#3c4043" line-height="1.6"><strong>User:</strong> {{user_display_name}}<br/><strong>Email:</strong> {{user_email}}<br/><strong>Alert type:</strong> {{alert_type}}<br/><strong>Reported at:</strong> {{timestamp}}</mj-text><mj-text font-size="15px" color="#3c4043" line-height="1.6">Please investigate and take appropriate action (e.g. reset the user''''s password, revoke sessions, disable the account).</mj-text></mj-column></mj-section>',
  header_section_code = 'std_header', footer_section_code = 'std_footer'
WHERE code = 'admin_unauthorized_alert' AND language_iso = 'en-US';
