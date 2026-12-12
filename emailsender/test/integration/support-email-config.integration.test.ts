/**
 * D-C1 support-email config injection — canonical end-user contract.
 *
 * End-user result encoded here before implementation:
 *  1. a transactional email whose caller does not provide `support_email`
 *     still renders the shared footer support link using the EmailSender
 *     config default;
 *  2. a caller-provided `support_email` always wins over the config default.
 *
 * This is a real integration path: live DB template/config resolution,
 * real EmailService rendering, real HTTP fake-Brevo server. Only test-created
 * sender_log rows are cleaned up.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import { BrevoClient } from "../../src/providers/brevo.js";
import { EmailService } from "../../src/services/email-service.js";
import { initTestDal, closeTestDal, getDal } from "../helpers/setup.js";
import { startFakeBrevoServer, type FakeBrevoServer } from "../helpers/fake-brevo-server.js";

let fakeBrevo: FakeBrevoServer;
const createdRequestIds: string[] = [];

beforeAll(async () => {
  initTestDal();
  fakeBrevo = await startFakeBrevoServer();
});

afterAll(async () => {
  await fakeBrevo.close();
  await closeTestDal();
});

afterEach(async () => {
  if (createdRequestIds.length === 0) return;
  const ids = createdRequestIds.splice(0);
  await getDal().getPool().query(
    `DELETE FROM emailsender.sender_log WHERE request_id = ANY($1)`,
    [ids],
  );
});

async function sendUserLocked(variables: Record<string, unknown>) {
  const requestId = `test-support-email-${randomUUID()}`;
  createdRequestIds.push(requestId);
  const svc = new EmailService(new BrevoClient("test-key", fakeBrevo.url));
  const response = await svc.sendEmail({
    requestId,
    templateCode: "user_locked",
    languageIso: "en-US",
    to: ["mario.rossi@example.com"],
    variables: {
      display_name: "Mario Rossi",
      locked_minutes: 5,
      ...variables,
    },
  });
  expect(response.success).toBe(true);
  const sent = fakeBrevo.receivedRequests.at(-1)?.body as { htmlContent?: string } | undefined;
  expect(sent?.htmlContent).toBeTruthy();
  return sent!.htmlContent!;
}

describe("D-C1 support email config injection", () => {
  it("uses the EmailSender support_email config when the caller omits it", async () => {
    const html = await sendUserLocked({});
    expect(html).toContain("mailto:about@primebrick.dev");
    expect(html).not.toContain("mailto:{{support_email}}");
  });

  it("uses the caller support_email when explicitly provided — caller wins", async () => {
    const html = await sendUserLocked({ support_email: "custom-support@example.com" });
    expect(html).toContain("mailto:custom-support@example.com");
    expect(html).not.toContain("mailto:about@primebrick.dev");
  });
});
