/** restore-send-probe — prova del 9 post-restore: ONE real send through the
 *  real EmailService path to the real test mailbox, then the outcome. */
import { createRedisClient } from "@primebrick/sdk";
import { initDal, syncHeraldMesh } from "../src/db/dal.js";
import { EmailService } from "../src/services/email-service.js";
await createRedisClient("redis://redis:6379");
await initDal();
await syncHeraldMesh();
const svc = new EmailService();
try {
  const res = await svc.sendEmail({
    request_id: `restore-prova9-${Date.now()}`,
    template_code: "otp_verification",
    to: ["tests+restore-prova9@primebrick.dev"],
    params: { otp: "123456", code: "123456", expires_minutes: "10" },
  } as never);
  console.log(`SEND-PROBE success=${res.success} error=${(res.error ?? "").slice(0, 140)}`);
} catch (err) {
  console.log(`SEND-PROBE threw: ${String((err as Error)?.message ?? err).slice(0, 160)}`);
}
process.exit(0);
