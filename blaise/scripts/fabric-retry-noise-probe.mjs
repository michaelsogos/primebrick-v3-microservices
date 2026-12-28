/**
 * fabric-retry-noise-probe — misura la disciplina di rumore del retry
 * stream-mancante sul path reale jetstreamSubscribe: sottoscrive uno stream
 * che non esistera' mai. Il retry e' infinito per design — il probe non
 * attende MAI la risoluzione: la finestra misura quanti warn il logger
 * emette sullo stdout del processo (li conta la spec, niente intercettazioni).
 * arg: secondi della finestra (default 70). Alla chiusura stampa il verdict.
 */
import { NatsClient } from "@primebrick/sdk";

const windowSecs = Number(process.argv[2] ?? 70);
await NatsClient.getConnection(process.env.FABRIC_PROBE_NATS_URL ?? "nats://primebrick-nats:4222");

void NatsClient.jetstreamSubscribe({
  stream: "PROBE_NEVEREXIST_STREAM",
  durable: "probe-neverexist",
  filterSubject: "probe.neverexist.subject",
  handler: async () => ({ ok: true }),
}).then(
  () => console.log("PROBE-UNEXPECTED-RESOLVED"),
  (e) => console.log("PROBE-FATAL " + String(e).slice(0, 120)),
);

setTimeout(() => {
  console.log(JSON.stringify({ probe: "window-closed", seconds: windowSecs }));
  process.exit(0);
}, windowSecs * 1000);
