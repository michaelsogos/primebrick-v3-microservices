/** redaction-probe — drives the REAL EmailService with a ceremony-shaped send
 *  carrying a probe secret, prints the terminal outcome. Bootstraps like index.ts. */
import { createRedisClient } from "@primebrick/sdk";
import { initDal, syncHeraldMesh } from "../src/db/dal.js";
import { EmailService } from "../src/services/email-service.js";
await createRedisClient("redis://redis:6379");
await initDal();
await syncHeraldMesh();
const svc = new EmailService();
const PROBE_SECRET = "PROBESECRET7x9q2mK4vN8wL1zR5tY3uI6oP0aSdFgHj";
try {
  const res = await svc.sendEmail({
    request_id: `redactprobe-${Date.now()}`,
    template_code: "kms_ceremony_share",
    to: ["tests+redactprobe@primebrick.dev"],
    variables: { share: PROBE_SECRET, code: "847291" },
  } as never);
  console.log(`REDACT-PROBE success=${res.success} error=${(res.error ?? "").slice(0, 120)}`);
} catch (err) {
  console.log(`REDACT-PROBE threw: ${String((err as Error)?.message ?? err).slice(0, 140)}`);
}
process.exit(0);
