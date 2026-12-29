/**
 * fabric-boot-race-probe — misura la convergenza della registrazione durable
 * concorrente sul path REALE makeNatsRoutes, in modo ermetico: stream
 * PROBEBRICK_<sfx> fresco, due batch concorrenti da 4 rotte ciascuno (la forma
 * esatta del boot herald: due makeNatsRoutes fire-and-forget). Stampa JSON:
 *   {"probe":"captured","stream":"...","subjects":[...],"missing":[...]}
 * poi pulisce stream+consumer (ermeticità: mai residui nella mesh).
 */
import { NatsClient, makeNatsRoutes } from "@primebrick/sdk";


const sfx = Math.random().toString(36).slice(2, 8);
const svc = `probebrick${sfx}`;
const stream = svc.toUpperCase();
const subjects = Array.from({ length: 8 }, (_, i) => `probebrick${sfx}.work.item${i}`);

const nc = await NatsClient.getConnection(process.env.FABRIC_PROBE_NATS_URL ?? "nats://primebrick-nats:4222");
const jsm = await NatsClient.getJetStreamManager();

const mkRoutes = (list) =>
  list.map((subject) => ({
    subject,
    durable: true,
    permission: null,
    payload_schema: null,
    handler: async () => ({ ok: true }),
  }));

try {
  // due batch concorrenti — la forma del boot reale (herald: send + notify senza await)
  await Promise.all([
    makeNatsRoutes(mkRoutes(subjects.slice(0, 4)), { serviceCode: svc, connection: nc }),
    makeNatsRoutes(mkRoutes(subjects.slice(4)), { serviceCode: svc, connection: nc }),
  ]);
  // la convergenza verify-retry può impiegare qualche secondo: attendi e poi misura
  await new Promise((r) => setTimeout(r, 4000));
  const info = await jsm.streams.info(stream);
  const captured = info.config.subjects ?? [];
  const missing = subjects.filter((s) => !captured.includes(s));
  console.log(JSON.stringify({ probe: "captured", stream, count: captured.length, missing }));
} catch (err) {
  console.log(JSON.stringify({ probe: "error", error: String(err).slice(0, 200) }));
} finally {
  try { await jsm.streams.delete(stream); } catch { /* assente = pulito */ }
}
process.exit(0);
