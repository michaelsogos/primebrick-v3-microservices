/**
 * outbound-guard-probe — drives the REAL EmailService send path against two
 * recipients (fabricated external domain vs owned primebrick.dev) and prints
 * the outcome of each as JSON. Bootstraps exactly like index.ts (initDal +
 * mesh sync) so the measurement is the production code path, never a mock.
 */
import { createRedisClient, extJsonStringify } from "@primebrick/sdk";
import { initDal, syncHeraldMesh } from "../src/db/dal.js";
import { EmailService } from "../src/services/email-service.js";

await createRedisClient("redis://redis:6379");
await initDal();
await syncHeraldMesh();

const svc = new EmailService();
const mk = (to: string) => ({
  request_id: `guardprobe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  template: "probe",
  to: [to],
  params: {},
});
const results: Record<string, string> = {};
for (const [label, addr] of [
  ["fake", "ux-cust-1@example.com"],
  ["owned", "tests+guardprobe@primebrick.dev"],
] as const) {
  try {
    const res = await svc.sendEmail(mk(addr) as never);
    results[label] = res.success ? "SENT-UNEXPECTEDLY" : `send-failure: ${res.error ?? ""}`.slice(0, 200);
  } catch (err) {
    results[label] = String((err as Error)?.message ?? err).slice(0, 200);
  }
}
console.log("PROBE-RESULTS " + extJsonStringify(results));
process.exit(0);
