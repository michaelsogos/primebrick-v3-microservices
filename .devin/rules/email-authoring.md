# Devin Rule: Email authoring standard (MJML)

## Trigger
- Applies whenever creating or editing email templates, sections, seeds,
  or anything under `emailsender/src/modules/templates/` or the send path
  in `emailsender/src/services/email-service.ts`.

## Canonical doc
**`docs/dev-guide/email-authoring.mdx` — read it before acting.** This file is a
pointer; the normative text lives in the canonical doc.

## Enforcement
- AI agent MUST author content mjml on the sections model — never externalize
  content fragments, only header/footer are reusable.
- AI agent MUST NEVER use or re-enable `mj-include` — composition is manual
  concatenation; the engine rejects it by construction.
- AI agent MUST NOT weaken strict validation on the write path.
