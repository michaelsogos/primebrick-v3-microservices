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
  user_locked: { severity: "warning", icon: "lock-amber" },
  passkey_removed: { severity: "warning", icon: "fingerprint-amber" },
  password_changed: { severity: "warning", icon: "lock-keyhole-amber" },
  storage_scan_error: { severity: "warning", icon: "scan-search-amber" },
  otp_verification: { severity: "info", icon: "shield-check-blue" },
  passkey_activated: { severity: "info", icon: "fingerprint-blue" },
  drive_share_link: { severity: "info", icon: "share-2-blue" },
  invitation_welcome: { severity: "success", icon: "user-plus-green" },
};

const SEVERITY = {
  destructive: { stops: ["#fb7185", "#dc2626", "#fb7185"], fallback: "#dc2626" },
  warning: { stops: ["#fde047", "#eab308", "#fde047"], fallback: "#eab308" },
  info: { stops: ["#38bdf8", "#2563eb"], fallback: "#2563eb" },
  success: { stops: ["#34d399", "#059669"], fallback: "#059669" },
};

function sql(query) {
  return execFileSync(
    "docker",
    ["exec", "primebrick-postgres-18", "psql", "-U", "primebrick", "-d", "primebrick", "-t", "-A", "-c", query],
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

// 4. manual all-template E2E harness exists (launched sparingly by hand — user directive)
import { existsSync } from "node:fs";
check("manual E2E harness herald/src/scripts/send-all-templates-e2e.ts exists",
  existsSync(new URL("../herald/src/scripts/send-all-templates-e2e.ts", import.meta.url)));

console.log(`\n═══ RESULT: ${passed} passed, ${failed} failed`);
if (failed > 0) { console.log("failures:", failures.length); process.exit(1); }
