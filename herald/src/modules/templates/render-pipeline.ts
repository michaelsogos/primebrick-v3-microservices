/**
 * render-pipeline — the pure email rendering engine (zero I/O, zero DB).
 *
 * User-ratified design (2026-12-10, probe-proven in ai-plans
 * feature-user-locked-event-transactional-email round 4):
 *
 *   sections concat → Handlebars compile FIRST → mjml2html strict → html + text
 *
 * Why handlebars-first: mjml compilation destroys `{{#if}}` conditionals
 * while variables and partials survive — proven empirically, never reorder.
 *
 * Policy gates enforced at construction:
 * - `mj-include` is a permanently DISABLED no-op feature for Primebrick
 *   (CVE-2025-67898 path traversal; v5 already ignores includes by default —
 *   silently ignoring author intent is worse than rejecting it, so the
 *   engine rejects the tag outright). Composition is manual concat only.
 * - validationLevel strict ALWAYS — malformed markup never reaches Brevo.
 */
import Handlebars from "handlebars";
import mjml2html from "mjml";
import { htmlToText } from "html-to-text";

export interface EmailSections {
  header?: string;
  content: string;
  footer?: string;
  /** optional `<mj-head>` inner markup (mj-attributes / mj-style) — the brand
   *  design-system discipline (ratified user_locked v4: uniform zero-padding
   *  grid + the destructive gradient band class). Sourced from the governed
   *  `email_html_head` config row, never hardcoded per-template. */
  head?: string;
}

export interface RenderEmailOptions {
  /** handlebars partials available to the template — resolved at render time */
  partials?: Record<string, string>;
  /** testing seam: render an already-composed document instead of sections */
  precomposedDocument?: string;
  /** hand-authored plain-text body — when present it wins over the
   *  auto-generated text version (ratified D-TXT escape valve). */
  text_override?: string;
}

export interface RenderedEmail {
  html: string;
  text: string;
}

const MJ_INCLUDE_PATTERN = /<mj-include[\s/>]/i;

function rejectDisabledFeatures(source: string): void {
  if (MJ_INCLUDE_PATTERN.test(source)) {
    throw new Error(
      "mj-include is permanently disabled in Primebrick emails (CVE-2025-67898) — compose sections by concatenation, never includes",
    );
  }
}

/** Concatenate section fragments into one `<mjml>` document — order is contractual;
 *  the optional head carries mj-attributes/mj-style (the v4 design discipline). */
export function composeEmailDocument(sections: EmailSections): string {
  const body = [sections.header, sections.content, sections.footer].filter((s) => s !== undefined).join("\n");
  const head = sections.head ? `<mj-head>${sections.head}</mj-head>` : "";
  return `<mjml>${head}<mj-body>${body}</mj-body></mjml>`;
}

function formatMjmlErrors(errors: Array<{ line?: number; message: string }>): string {
  return errors.map((e) => (e.line !== undefined ? `line ${e.line}: ${e.message}` : e.message)).join("; ");
}

async function compileStrict(mjmlDocument: string): Promise<string> {
  rejectDisabledFeatures(mjmlDocument);
  try {
    const result = await mjml2html(mjmlDocument, { validationLevel: "strict" });
    if (result.errors && result.errors.length > 0) {
      throw new Error(`mjml strict validation failed: ${formatMjmlErrors(result.errors)}`);
    }
    return result.html;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("mjml strict validation failed")) throw err;
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`mjml strict validation failed: ${detail}`);
  }
}

/**
 * Render sections + variables into the final html/text pair.
 * Pipeline order is contractual: interpolate THEN compile.
 */
export async function renderEmail(
  sections: EmailSections,
  variables: Record<string, unknown>,
  options?: RenderEmailOptions,
): Promise<RenderedEmail> {
  const document = options?.precomposedDocument ?? composeEmailDocument(sections);
  rejectDisabledFeatures(document);

  const handlebars = Handlebars.create();
  if (options?.partials) {
    for (const [name, source] of Object.entries(options.partials)) {
      handlebars.registerPartial(name, source);
    }
  }
  const interpolated = handlebars.compile(document)(variables);

  const html = await compileStrict(interpolated);
  const text = options?.text_override ?? htmlToText(html, { wordwrap: false });
  return { html, text };
}

/**
 * Save-time validation gate for section fragments (R2 write path).
 * Returns human-precise error lines; empty array means the fragment is valid.
 */
export async function validateMjmlFragment(fragmentSource: string): Promise<string[]> {
  try {
    await compileStrict(composeEmailDocument({ content: fragmentSource }));
    return [];
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return [detail.replace(/^mjml strict validation failed: /, "")];
  }
}
