/**
 * fabric-pin-probe — osservatore indipendente dei subject affinity pin.
 *
 * Gira DENTRO un container di fabric (docker exec <lane-brick> bun
 * /mnt/host/.../fabric-pin-probe.mjs <affinity> <windowMs>): sottoscrive
 * `pin.af.<affinity>.>` su core NATS e stampa una riga JSON per ogni
 * messaggio osservato — fanout core NATS: la sonda e' una sottoscrizione
 * indipendente, riceve la sua copia senza rubare il consumo ai brick
 * (i queue group distribuiscono solo tra membri dello stesso gruppo;
 * una subscription nuda e' un destinatario a parte — misura, mai furto).
 *
 * Esce da sola dopo windowMs — la spec la spawna in apertura e ne raccoglie
 * stdout a fine flussi: le osservazioni si attribuiscono alle finestre per
 * timestamp, mai per stato condiviso.
 */
import { NatsClient } from "@primebrick/sdk";

const [affinity, windowMsRaw] = process.argv.slice(2);
const windowMs = Number(windowMsRaw ?? 90000);
if (!affinity) {
  console.error("usage: fabric-pin-probe.mjs <affinity> <windowMs>");
  process.exit(2);
}

const nc = await NatsClient.getConnection(process.env.FABRIC_PROBE_NATS_URL ?? "nats://primebrick-nats:4222");
const subject = `pin.af.${affinity}.>`;
const sub = nc.subscribe(subject);
console.log(JSON.stringify({ probe: "subscribed", subject, at: Date.now() }));

const timer = setTimeout(() => {
  console.log(JSON.stringify({ probe: "window-closed", at: Date.now() }));
  process.exit(0);
}, windowMs);

for await (const msg of sub) {
  console.log(JSON.stringify({ probe: "observed", subject: msg.subject, at: Date.now() }));
}
clearTimeout(timer);
