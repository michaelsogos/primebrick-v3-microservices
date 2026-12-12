/**
 * template-composition — lazy resolution of template fragments (R3).
 *
 * The template IS the content; header/footer are shared fragments resolved
 * AT RENDER TIME so editing a section propagates without re-saving any
 * template (ratified SEC1 model). Language ownership chain (ratified L2=B,
 * corrected COMM-only): an explicit recipient language wins; when absent,
 * EmailSender resolves org-default `default_transactional_communication_language_iso`
 * as the requested language (en-US last resort when unconfigured), then applies template
 * availability fallback → org-default → en-US. Resolution failures throw —
 * a template that cannot compose never silently degrades.
 *
 * Store is dependency-injected: no SQL leaks into this module. Services wire
 * the governed svcFor lookups; tests may provide their own adapters over the
 * same contract.
 */
import type { EmailSections } from "./render-pipeline.js";

export interface TemplateRow {
  uuid: string;
  code: string;
  language_iso: string;
  subject?: string;
  content_mjml?: string;
  header_section_code?: string;
  footer_section_code?: string;
  text_override?: string;
  body_html?: string;
  body_text?: string;
}

export interface CompositionStore {
  template(code: string, language: string): Promise<TemplateRow | null>;
  section(code: string, kind: "header" | "footer", language: string): Promise<string | null>;
  configValue(key: string): Promise<string | undefined>;
}

export async function resolveTemplateWithFallback(
  store: CompositionStore,
  code: string,
  languageIso?: string,
): Promise<TemplateRow> {
  // Absence means "recipient preference unknown": EmailSender owns the
  // org-default resolution before any template-availability fallback starts.
  const orgDefault = await store.configValue("default_transactional_communication_language_iso");
  const requested = languageIso ?? orgDefault ?? "en-US";

  const direct = await store.template(code, requested);
  if (direct) return direct;

  if (orgDefault && orgDefault !== requested) {
    const orgRow = await store.template(code, orgDefault);
    if (orgRow) return orgRow;
  }

  if (requested !== "en-US") {
    const fallback = await store.template(code, "en-US");
    if (fallback) return fallback;
  }
  throw new Error(`Template not found in any fallback language: ${code} (requested ${requested})`);
}

export async function resolveComposition(
  store: CompositionStore,
  template: TemplateRow,
): Promise<EmailSections> {
  if (!template.content_mjml) {
    throw new Error(`template ${template.code} (${template.language_iso}) has no content_mjml — cannot compose`);
  }
  const [header, footer] = await Promise.all([
    template.header_section_code
      ? resolveSectionOrThrow(store, template.header_section_code, template.language_iso, "header", template.code)
      : Promise.resolve(""),
    template.footer_section_code
      ? resolveSectionOrThrow(store, template.footer_section_code, template.language_iso, "footer", template.code)
      : Promise.resolve(""),
  ]);
  return { header, content: template.content_mjml, footer };
}

async function resolveSectionOrThrow(
  store: CompositionStore,
  code: string,
  language: string,
  kind: "header" | "footer",
  templateCode: string,
): Promise<string> {
  const source = await store.section(code, kind, language);
  if (source === null) {
    throw new Error(`template ${templateCode}: missing ${kind} section '${code}' in ${language} or en-US — composition impossible`);
  }
  return source;
}
