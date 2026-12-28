/**
 * fabric-stream-census-probe — censimento stream jetstream della mesh.
 * Stampa una riga per stream: `NAME => subject1,subject2` + TOTAL-STREAMS.
 * Harness permanente delle spec fabric — mai cancellare.
 */
import { NatsClient } from "@primebrick/sdk";

const nc = await NatsClient.getConnection(process.env.FABRIC_PROBE_NATS_URL ?? "nats://primebrick-nats:4222");
const jsm = await NatsClient.getJetStreamManager();
let n = 0;
for await (const s of jsm.streams.list()) {
  n++;
  console.log(s.config.name + " => " + (s.config.subjects ?? []).join(","));
}
console.log("TOTAL-STREAMS=" + n);
process.exit(0);
