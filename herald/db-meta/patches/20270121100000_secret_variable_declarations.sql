-- SECRET VARIABLE DECLARATIONS — the machine-readable custody flag (user
-- directive T1 2026-12-21). The uniform redaction machinery in email-service
-- reads `secret: true` on template variable declarations: terminal sender_log
-- rows carry the [redacted] marker in place of the value, in the interpolated
-- body AND the request payload, while the dispatched email stays intact.
-- The share variable was already prose-declared "secret custody material" —
-- this makes the declaration machine-enforceable. One rule, zero hardcoded
-- template names: any present/future template gets the treatment by declaring.
UPDATE herald.email_templates
SET variables = jsonb_set(variables, '{share,secret}', 'true'::jsonb, true),
    updated_at = now()
WHERE code = 'kms_ceremony_share';
