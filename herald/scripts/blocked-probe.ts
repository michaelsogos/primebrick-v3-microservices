/** blocked-probe — drives the REAL EmailService with a ceremony-shaped send to a
 *  FORBIDDEN domain: the guard must throw, and the audit row must appear.
 *  Bootstraps like index.ts. Prints THREW:yes|no. */
import { createRedisClient } from "@primebrick/sdk";
import { initDal, syncHeraldMesh } from "../src/db/dal.js";
import { EmailService } from "../src/services/email-service.js";
await createRedisClient("redis://redis:6379");
await initDal();
await syncHeraldMesh();
const svc = new EmailService();
export const BLOCKED_SECRET = "T3BLOCKEDSECRET7x9q2mK4vN8wL1zR5tY3uI6oP0a";
let threw: unknown = null;
try {
  await svc.acceptSend({
    request_id: `blockedprobe-${Date.now()}`,
    template_code: "kms_ceremony_share",
    language_iso: "en-US",
    to: ["custody-spec@forbidden-example.com"],
    variables: { share: BLOCKED_SECRET, code: "112233" },
  } as never);
} catch (e) {
  threw = e;
}
console.log("THREW:" + (threw ? "yes" : "no") + " msg:" + String((threw as Error)?.message ?? "").slice(0, 80));
process.exit(0);
