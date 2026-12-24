/** send-all-templates-e2e — MANUAL all-template visual-verification harness.
 *
 *  User directive 2026-12-21: sends every transactional email template once,
 *  EN-only, to tests+<template-code>@primebrick.dev — one at a time, sequential,
 *  so each rendering can be verified individually in the real mailbox.
 *
 *  SPARING LAUNCH ONLY — every run spams the shared tests@ mailbox with the full
 *  template family. This is a manual verification tool, never wired into CI.
 *
 *  Mock variables are realistic-but-fake; the ceremony share is a probe string,
 *  never real custody material. Runs INSIDE the herald container:
 *    docker exec primebrick-herald-dev bun src/scripts/send-all-templates-e2e.ts
 */
import { createRedisClient } from "@primebrick/sdk";
import { initDal, syncHeraldMesh } from "../src/db/dal.js";
import { EmailService } from "../src/services/email-service.js";

const PAUSE_MS = 2500;
const RUN = Date.now().toString(36);

const MOCKS: Record<string, Record<string, unknown>> = {
  admin_unauthorized_alert: {
    alert_type: "Repeated forbidden action attempts",
    timestamp: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC",
    user_email: "mario.rossi@acme.local",
    user_display_name: "Mario Rossi",
  },
  drive_share_link: {
    file_name: "Q4-Financial-Report.pdf",
    share_link: "https://share.primebrick.dev/s/mock-e2e-link",
    expires_at: "2026-12-28",
    support_email: "support@primebrick.dev",
  },
  invitation_welcome: {
    display_name: "Mario Rossi",
    welcome_link: "https://app.primebrick.dev/welcome#token=mock-e2e-token",
  },
  kms_ceremony_share: {
    share: `MOCKSHARE${RUN}notrealcustodymaterial0000`,
    code: "847291",
  },
  otp_verification: { otp_code: "482916", display_name: "Mario Rossi" },
  passkey_activated: {
    display_name: "Mario Rossi",
    passkey_label: "MacBook Pro Touch ID",
    alert_link: "https://app.primebrick.dev/security/mock-e2e",
    admin_mailto: "admin@acme.local",
  },
  passkey_removed: {
    display_name: "Mario Rossi",
    passkey_label: "YubiKey 5C",
    alert_link: "https://app.primebrick.dev/security/mock-e2e",
    admin_mailto: "admin@acme.local",
  },
  password_changed: {
    display_name: "Mario Rossi",
    alert_link: "https://app.primebrick.dev/security/mock-e2e",
    admin_mailto: "admin@acme.local",
  },
  storage_file_quarantined: {
    object_key: "uploads/invoices/scan_0042.exe",
    namespace_code: "drive",
    size_bytes: "248320",
    sha256: "9f2c8a1b4e6d3a5f7c9e1b2d4a6c8e0f1a3b5c7d9e2f4a6b8c0d1e3f5a7b9c0d",
    engine: "primebrick-internal",
    reason: "EICAR-Test-Signature",
    support_email: "support@primebrick.dev",
  },
  storage_scan_error: {
    object_key: "uploads/media/archive-2019.zip",
    namespace_code: "drive",
    size_bytes: "15728640",
    sha256: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b",
    engine: "primebrick-internal",
    reason: "Encrypted archive — content not inspectable",
    support_email: "support@primebrick.dev",
  },
  user_locked: {
    display_name: "Mario Rossi",
    locked_minutes: "15",
    support_email: "support@primebrick.dev",
  },
};

const ORDER = [
  "invitation_welcome",
  "otp_verification",
  "password_changed",
  "passkey_activated",
  "passkey_removed",
  "user_locked",
  "drive_share_link",
  "storage_file_quarantined",
  "storage_scan_error",
  "admin_unauthorized_alert",
  "kms_ceremony_share",
];

await createRedisClient("redis://redis:6379");
await initDal();
await syncHeraldMesh();
const svc = new EmailService();

// parsimony filter (user directive: manual launches only, never spam) —
// `bun send-all-templates-e2e.ts otp_verification user_locked` sends only those.
const only = process.argv.slice(2).filter((a) => ORDER.includes(a));
const SELECTED = only.length ? ORDER.filter((c) => only.includes(c)) : ORDER;

console.log(`send-all-templates-e2e run ${RUN} — ${SELECTED.length}/${ORDER.length} templates, sequential, EN-only`);
const results: Array<{ code: string; ok: boolean; detail: string }> = [];
for (const code of SELECTED) {
  const to = [`tests+${code.replaceAll("_", "-")}@primebrick.dev`];
  try {
    const res = await svc.sendEmail({
      request_id: `e2e-alltpl-${RUN}-${code}`,
      template_code: code,
      language_iso: "en-US",
      to,
      variables: MOCKS[code],
    } as never);
    results.push({ code, ok: res.success, detail: res.success ? `sent → ${to[0]}` : (res.error ?? "").slice(0, 90) });
    console.log(`${res.success ? "SENT " : "FAIL "} ${code} → ${to[0]}`);
  } catch (err) {
    results.push({ code, ok: false, detail: String((err as Error)?.message ?? err).slice(0, 90) });
    console.log(`THROW ${code}: ${String((err as Error)?.message ?? err).slice(0, 90)}`);
  }
  await new Promise((r) => setTimeout(r, PAUSE_MS));
}
const sent = results.filter((r) => r.ok).length;
console.log(`done — ${sent}/${ORDER.length} sent`);
process.exit(sent === ORDER.length ? 0 : 1);
