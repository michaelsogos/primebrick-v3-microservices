/**
 * D2 — email template severity-design spec (governed, user directive 2026-12-21).
 *
 * End-user contract: every transactional email template carries the ceremony-standard
 * visual anatomy — the severity gradient band (gradients taken from the design-system
 * bordered dialogs, translated to email CSS) + the 56px lucide icon left of the title.
 * Icons are immutable published assets in the avalon public-asset plane.
 *
 * Matrix ratified in chat: destructive = security alarms, warning = security events,
 * info = neutral information, success = welcome.
 *
 * Run from repo root: node scripts/email-template-design.test.mjs
 */
import { execFileSync } from "node:child_process";

const MATRIX = {
  admin_unauthorized_alert: { severity: "destructive", icon: "shield-alert-red" },
  storage_file_quarantined: { severity: "destructive", icon: "shield-x-red" },
  kms_ceremony_share: { severity: "destructive", icon: "rotate-ccw-key-red" },
  user_locked: { severity: "destructive", icon: "shield-red" },
  passkey_removed: { severity: "warning", icon: "fingerprint-yellow" },
  storage_scan_error: { severity: "warning", icon: "file-lock-yellow" },
  otp_verification: { severity: "primary", icon: "shield-check-sky" },
  drive_share_link: { severity: "primary", icon: "share-2-sky" },
  document_ready: { severity: "primary", icon: "file-check-sky" },
  password_changed: { severity: "success", icon: "shield-lock-green" },
  passkey_activated: { severity: "success", icon: "fingerprint-green" },
  invitation_welcome: { severity: "success", icon: "user-green" },
};

const SEVERITY = {
  destructive: { stops: ["#fb7185", "#dc2626", "#fb7185"], fallback: "#dc2626" },
  warning: { stops: ["#fde047", "#eab308", "#fde047"], fallback: "#eab308" },
  primary: { stops: ["#0ea5e9", "#6366f1", "#0ea5e9"], fallback: "#6366f1" },
  success: { stops: ["#34d399", "#059669"], fallback: "#059669" },
};

function sql(query) {
  return execFileSync(
    "docker",
    ["exec", "postgres", "psql", "-U", "primebrick", "-d", "primebrick", "-t", "-A", "-c", query],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  ).trim();
}

let passed = 0;
let failed = 0;
const failures = [];
function check(label, ok, detail) {
  if (ok) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; failures.push(label); console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`); }
}

console.log("═══ D2 email template severity design — contract verification");

// 1. head config carries all four severity gradient classes with correct stops
const head = sql("select value from herald.config_entries where key='email_html_head'");
for (const [sev, def] of Object.entries(SEVERITY)) {
  const classPresent = head.includes(`.pb-band-${sev}`);
  const stopsPresent = def.stops.every((s) => head.toLowerCase().includes(s.toLowerCase()));
  check(`head: pb-band-${sev} class with correct gradient stops`, classPresent && stopsPresent,
    !classPresent ? "class missing" : "gradient stops missing");
}

// 2. per template, every language row: band anatomy + fallback + icon reference
for (const [code, spec] of Object.entries(MATRIX)) {
  const rows = sql(`select language_iso, coalesce(content_mjml,'') from herald.email_templates where code='${code}' and deleted_at is null order by language_iso`);
  if (!rows) { check(`${code}: template rows exist`, false, "no rows"); continue; }
  const lines = rows.split("\n").filter(Boolean);
  for (const line of lines) {
    const sep = line.indexOf("|");
    const lang = line.slice(0, sep);
    const mjml = line.slice(sep + 1);
    const sev = SEVERITY[spec.severity];
    const bandOk = mjml.includes(`pb-band-${spec.severity}`);
    const fallbackOk = mjml.toLowerCase().includes(`background-color="${sev.fallback}"`.toLowerCase());
    const iconOk = mjml.includes(`email/v1/${spec.icon}.png`);
    check(`${code}/${lang}: severity band + fallback + icon`, bandOk && fallbackOk && iconOk,
      [!bandOk && "no band class", !fallbackOk && "no fallback color", !iconOk && "no icon ref"].filter(Boolean).join(", "));
  }
}

// 3. every icon in the matrix exists as active published asset
const neededIcons = [...new Set(Object.values(MATRIX).map((m) => m.icon))];
for (const icon of neededIcons) {
  const row = sql(`select count(*) from avalon.public_assets where asset_key='email/v1/${icon}.png' and status='active'`);
  check(`asset email/v1/${icon}.png active in plane`, row === "1", `count=${row}`);
}


// 3.4 gradient strips as rasterized PNGs (D4): every band row carries the strip
// image of its severity — CSS gradients are dead code in Outlook's Word engine,
// the PNG is the only universal rendering. Fallback solid bgcolor stays behind it.
for (const [code, spec] of Object.entries(MATRIX)) {
  const rowsSql = sql(`select language_iso||'|'||coalesce(content_mjml,'') from herald.email_templates where code='${code}' and deleted_at is null order by language_iso`);
  for (const line of rowsSql.split("\n").filter(Boolean)) {
    const sep = line.indexOf("|");
    const lang = line.slice(0, sep);
    const mjml = line.slice(sep + 1);
    const stripRefRe = null; // hash-keyed since D6
    const stripMatch = mjml.match(new RegExp(`email/v1/band-${spec.severity}-[0-9a-f]{8}\.png`));
    check(`${code}/${lang}: gradient strip img hash-keyed`, stripMatch !== null, "strip missing or not hash-keyed");
    if (stripMatch) {
      const assetRow = sql(`select pa.status from avalon.public_assets pa where pa.asset_key='${stripMatch[0]}' and pa.status='active'`);
      check(`${code}/${lang}: referenced strip active in plane`, assetRow === "active", stripMatch[0] + " not active");
    }
    const imgRe = new RegExp(`<img[^>]*band-${spec.severity}-[0-9a-f]{8}\.png[^>]*width="550"[^>]*height="6"`);
    check(`${code}/${lang}: strip geometry 550x6`, imgRe.test(mjml.replace(/width="550" height="6"/, 'width="550" height="6"')), "wrong strip geometry");
  }
}
// the 4 strip assets live in the plane

// head config: primary stops are the brand logo-light gradient (sky-500→indigo-500)
const headRow2 = sql("select value from herald.config_entries where key='email_html_head' and deleted_at is null limit 1");
check("head: primary stops brand-corrected", headRow2.includes("#0ea5e9") && headRow2.includes("pb-band-primary"), "stops not corrected");

// 3.5 copy contract (user verbatim 2026-12-21): key phrases bold + secondary text in body style
const COPY_ASSERTIONS = [
  ["invitation_welcome", "<strong>expire in 7 days</strong>", "bold expiry phrase"],
  ["otp_verification", "<strong>expires in 5 minutes</strong>", "bold expiry phrase"],
  ["user_locked", "<strong>locked for {{locked_minutes}}", "bold locked-for duration"],
  ["drive_share_link", 'font-size="15px" color="#3c4043"', "post-CTA in body style"],
];
for (const [code, needle, label] of COPY_ASSERTIONS) {
  const row = sql(`select coalesce(content_mjml,'') from herald.email_templates where code='${code}' and language_iso='en-US' and deleted_at is null`);
  check(`${code}: ${label}`, row.includes(needle), "missing");
}
// invitation post-CTA secondary lines must not use the 13px gray style anymore
const invRow = sql("select coalesce(content_mjml,'') from herald.email_templates where code='invitation_welcome' and language_iso='en-US' and deleted_at is null");
check("invitation: no 13px gray secondary style", !invRow.includes('font-size="13px" color="#5f6368"'), "still present");
const otpRow = sql("select coalesce(content_mjml,'') from herald.email_templates where code='otp_verification' and language_iso='en-US' and deleted_at is null");
check("otp: no 13px gray secondary style", !otpRow.includes('font-size="13px" color="#5f6368"'), "still present");
// primary CTAs render as buttons — never inline links (consistency ratification)
const invBtn = sql("select coalesce(content_mjml,'') from herald.email_templates where code='invitation_welcome' and language_iso='en-US' and deleted_at is null");
check("invitation: primary CTA is mj-button", invBtn.includes("<mj-button"), "still inline link");
// logo asset: rendered from the canonical vector at exact display density — no 510px downscale blur
const logoRow = sql("select ov.size_bytes, ov.sha256 from avalon.public_assets pa join avalon.object_versions ov on ov.uuid = pa.object_version_uuid where pa.asset_key='email/v1/logo-mail.png' and pa.status='active'");
check("logo-mail.png asset present (vector-re-render verified manually)", logoRow.length > 5, "missing");

// 4. manual all-template E2E harness exists (launched sparingly by hand — user directive)
import { existsSync } from "node:fs";
check("manual E2E harness herald/scripts/send-all-templates-e2e.ts exists",
  existsSync(new URL("../herald/scripts/send-all-templates-e2e.ts", import.meta.url)));

console.log(`\n═══ RESULT: ${passed} passed, ${failed} failed`);
if (failed > 0) { console.log("failures:", failures.length); process.exit(1); }
