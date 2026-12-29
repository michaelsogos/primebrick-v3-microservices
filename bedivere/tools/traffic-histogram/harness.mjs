/**
 * Harness misura istogrammi rate-limit — security-lane.
 * C1 sampler: contatori Redis campionati a cadenza sub-window (RESP raw, zero deps).
 * C2 driver: traffico guidato via gateway reale, nella forma dichiarata da --shape.
 * C3 aggregatore: istogrammi per classe + artifact con denominatore dichiarato.
 *
 * LA FAMIGLIA DELLE CURVE (frame canonico security-rate-limit-baseline-thresholds.md):
 * la soglia di rate-limit e' un TRADE-OFF tra curve misurate — blocca il 10x bot,
 * mai tocca il 3x utente. Le shape implementate sono gli attori di quella famiglia:
 *
 *   waves/h3  — BOT PURO: velocita' macchina senza delay. NON PERDERE queste shape:
 *               un giorno evolveranno in STRESS TEST — N attori simultanei che il
 *               rate limiting blocca tutti, ma che nel frattempo generano carico:
 *               la misura di quanto l'infrastruttura regge sotto attacco reale.
 *   smartbot  — il bot AI-era che si crede umano: ~1 azione/secondo sostenuta con
 *               jitter, nessuna pausa vera. I bot moderni auto-inseriscono delay per
 *               passare sotto le soglie semplici — non ci proteggiamo del tutto,
 *               ma lo misuriamo per mitigare il piu' possibile.
 *   user      — l'umano realistico: think-time tra le azioni, pause di lettura,
 *               e DENTRO il flusso i micro-burst macchina che il browser genera
 *               per lui (bulk export = enumerazione a velocita' macchina anche per
 *               l'utente paziente — useBulkActions.svelte.ts:123-126, page_size 200).
 *               --x N accelera lo scenario comprimendo i think-time: X=1 umano
 *               realistico, X=2/3/4 utenti sempre piu' veloci — il punto in cui
 *               la curva incrocia lo smartbot e' la linea del trade-off.
 */
import net from "node:net";
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, a) => { if (v.startsWith("--")) acc.push([v.slice(2), a[i + 1]]); return acc; }, []));
const DURATION_SEC = Number(args["duration-sec"] ?? 60);
const WAVES = Number(args["burst-waves"] ?? 4);
const WAVE_SIZE = Number(args["wave-size"] ?? 30);
const OUT = args.out ?? "out/artifact.json";
const MODE = args.mode ?? "auth-public";
const SHAPE = args.shape ?? "waves";
const X = Number(args["x"] ?? 1);
const REDIS_HOST = process.env.HARNESS_REDIS_HOST ?? "primebrick-redis";
const GATEWAY = process.env.HARNESS_GATEWAY ?? "http://host.docker.internal:3001";
const LOGIN_PATH = "/api/v1/auth/login";
const LIST_PATH = "/svc/crm/api/v1/entities/customer/list";
const ANALYSIS_BUCKET_MS = 5000;

// --- RESP client minimale (SCAN/MGET) ---------------------------------------
function respEncode(parts) {
  let out = `*${parts.length}\r\n`;
  for (const p of parts) out += `$${Buffer.byteLength(p)}\r\n${p}\r\n`;
  return out;
}
class RedisRaw {
  constructor() { this.buf = Buffer.alloc(0); this.waiters = []; }
  connect(host, port) {
    return new Promise((resolve, reject) => {
      this.sock = net.connect(port, host, () => resolve());
      this.sock.on("error", reject);
      this.sock.on("data", (chunk) => {
        this.buf = Buffer.concat([this.buf, chunk]);
        while (true) {
          const parsed = this.tryParse(this.buf, 0);
          if (!parsed) break;
          const [value, consumed] = parsed;
          this.buf = this.buf.subarray(consumed);
          const w = this.waiters.shift();
          if (w) w(value); else break;
        }
      });
    });
  }
  tryParse(buf, off) {
    if (buf.length <= off) return null;
    const type = String.fromCharCode(buf[off]);
    const eol = buf.indexOf("\r\n", off);
    if (eol === -1) return null;
    const line = buf.subarray(off + 1, eol).toString();
    if (type === "+") return [line, eol + 2 - off];
    if (type === "-") return [new Error(line), eol + 2 - off];
    if (type === ":") return [Number(line), eol + 2 - off];
    if (type === "$") {
      const len = Number(line);
      if (len === -1) return [null, eol + 2 - off];
      const start = eol + 2;
      if (buf.length < start + len + 2) return null;
      return [buf.subarray(start, start + len).toString(), start + len + 2 - off];
    }
    if (type === "*") {
      const n = Number(line);
      if (n === -1) return [null, eol + 2 - off];
      const items = [];
      let pos = eol + 2;
      for (let i = 0; i < n; i++) {
        const r = this.tryParse(buf, pos);
        if (!r) return null;
        items.push(r[0]);
        pos += r[1];
      }
      return [items, pos - off];
    }
    throw new Error(`RESP type sconosciuto: ${type}`);
  }
  cmd(...parts) {
    return new Promise((resolve) => {
      this.waiters.push(resolve);
      this.sock.write(respEncode(parts.map(String)));
    });
  }
  async scanAll(match) {
    const keys = [];
    let cursor = "0";
    do {
      const reply = await this.cmd("SCAN", cursor, "MATCH", match, "COUNT", 500);
      cursor = reply[0];
      keys.push(...reply[1]);
    } while (cursor !== "0");
    return keys;
  }
}

// --- C2 burst driver ---------------------------------------------------------
const burstReport = { requests_sent: 0, responses_observed: 0, status_counts: {}, errors: 0 };
// timeline empirica per-richiesta [offsetMs_da_burst_start, status] — la materia
// prima per contare le richieste emesse fino al primo would-block (TASK 22):
// matching empirico contro i log piattaforma, MAI aritmetica derivata.
const requestTimeline = [];
let burstEpochStart = 0;
let actorUuid = null;
function recordRequest(status) {
  requestTimeline.push([Date.now() - burstEpochStart, status]);
}
function psqlQuery(sql) {
  const r = spawnSync('docker', ['exec', '-i', 'postgres', 'psql', '-U', 'primebrick', '-d', 'primebrick', '-qAt', '-c', sql], { encoding: 'utf8', timeout: 15000 });
  return (r.stdout ?? '').trim();
}
const cleanupReport = { actor_destroyed: false, actor_name: null };
let actorCookie = null;
let actorName = null;
let actorPassword = null;

async function mintAndLogin() {
  const { mintEphemeralAdminActor, loginActor } = await import(
    new URL("../../../../primebrick-workspace/scripts/test-auth-actor.mjs", import.meta.url).href
  );
  const suffix = Math.random().toString(36).slice(2, 8);
  const actor = await mintEphemeralAdminActor(`harness-cal-${suffix}`);
  actorName = actor.username;
  actorPassword = actor.password;
  const token = await loginActor({ username: actor.username, password: actor.password });
  actorCookie = `access_token=${token}`;
  burstReport.actor_login = true;
  // user_key del rate limiter = uuid user_profiles — la chiave di matching
  // empirica degli eventi rate_limit_would_block nei log del brick.
  actorUuid = psqlQuery(`SELECT uuid FROM public.user_profiles WHERE idp_username = '${actor.username}'`) || null;
}

async function destroyActor() {
  if (!actorName) return;
  try {
    const { destroyEphemeralActor } = await import(
      new URL("../../../../primebrick-workspace/scripts/test-auth-actor.mjs", import.meta.url).href
    );
    await destroyEphemeralActor(actorName);
    cleanupReport.actor_destroyed = true;
    cleanupReport.actor_name = actorName;
  } catch { /* best effort — ledgered in artifact */ }
}

/** USER — l'umano realistico (frame canonico piano). Scenario: navigazione lista,
 *  paginazione, sort/filter con think-time umani divisi per X; ogni 4 cicli un
 *  bulk export — enumerazione a velocita' MACCHINA perche' e' il browser a guidarla
 *  (cap wire misurato max 100 — useBulkActions chiede 200 e oggi fallirebbe: anomalia ledgered), mai compressa da X,
 *  seguita dalla pausa lunga dell'attesa. Superficie misurata: list endpoint
 *  variants — mix meta/detail NON coperto in questa versione, dichiarato onesto. */
async function burstUser() {
  burstReport.shape = "user-realistic";
  burstReport.concurrency = 1;
  burstReport.think_time_model = `base X=1: azioni ogni 2-6s in attivita', pause lettura 5-12s, pausa lunga 20-30s post-export; think-time divisi per X (questa corsa X=${X}), burst macchina mai compressi`;
  burstReport.actions_by_kind = {};
  const rnd = (min, max) => min + Math.random() * (max - min);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const deadline = Date.now() + DURATION_SEC * 1000;
  const fire = async (label, query) => {
    burstReport.requests_sent++;
    let rows = null;
    try {
      const r = await fetch(`${GATEWAY}${LIST_PATH}?${query}`, { headers: { cookie: actorCookie } });
      burstReport.responses_observed++;
      burstReport.status_counts[r.status] = (burstReport.status_counts[r.status] ?? 0) + 1;
      recordRequest(r.status);
      if (r.status === 200) { const body = await r.json(); rows = body?.rows?.length ?? body?.items?.length ?? 0; }
    } catch (e) { burstReport.errors++; (burstReport.error_samples ??= []).length < 5 && burstReport.error_samples.push(String(e?.cause?.message ?? e?.message ?? e).slice(0, 120)); }
    burstReport.actions_by_kind[label] = (burstReport.actions_by_kind[label] ?? 0) + 1;
    return rows;
  };
  let cycles = 0;
  while (Date.now() < deadline) {
    cycles++;
    await fire("navigate_first_page", "page_size=50&page=1");
    await sleep(rnd(3000, 6000) / X);
    const pages = 1 + Math.floor(Math.random() * 3);
    for (let p = 0; p < pages && Date.now() < deadline; p++) {
      await fire("paginate", `page_size=50&page=${p + 2}`);
      await sleep(rnd(2000, 5000) / X);
    }
    if (Math.random() < 0.6 && Date.now() < deadline) {
      await fire("sort_or_filter", "page_size=50&page=1&sort=name");
      await sleep(rnd(3000, 7000) / X);
    }
    if (cycles % 4 === 0 && Date.now() < deadline) {
      // bulk export: il BROWSER enumera a velocita' macchina e SI FERMA all'ultima
      // pagina (rows < page_size) — mai oltre, pena 400 Page-out-of-range misurato.
      // fix 2026-12-28: il campo wire e' rows NON items (misurato live: {rows,page,page_size,total})
      // — il parsing items degenerava l'enumerazione a 1 pagina/export, bug di misura.
      // dev DB ~398 righe = 4 pagine/export; 25 export di fila approssimano il volume
      // di UN export tenant-10k-righe (100 pagine) — approssimazione dichiarata.
      for (let e = 0; e < 25 && Date.now() < deadline; e++) {
        for (let pg = 1; pg <= 10 && Date.now() < deadline; pg++) {
          const rows = await fire("bulk_export_enumeration", `page_size=100&page=${pg}`);
          if (rows === null || rows < 100) break;
        }
      }
      await sleep(rnd(20000, 30000) / X);
    } else if (Date.now() < deadline) {
      await sleep(rnd(5000, 12000) / X);
    }
  }
  burstReport.scenario = {
    cycles_completed: cycles,
    multiplier_x: X,
    duration_sec: DURATION_SEC,
    bulk_burst: "100 richieste page_size=100 (cap wire misurato <=100) a velocita' macchina ogni 4 cicli — enumerazione 10k righe guidata dal browser",
    surface_scope: "list endpoint variants — meta/detail non coperti in questa versione",
  };
}

/** SMARTBOT — il bot AI-era che mimica l'umano: ritmo sostenuto ~1 azione/secondo
 *  con jitter, zero pause vere, zero think-time. Sotto una soglia ingenua questo
 *  ritmo passa (300 req/finestra < 600): la misura serve a quantificare quanto
 *  volume uno smart bot estrae restando invisibile al rate limiting puro —
 *  motivazione della anomaly detection comportamentale, mai del muro solo. */
async function burstSmartbot() {
  burstReport.shape = "smartbot-human-mimic";
  burstReport.concurrency = 1;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const deadline = Date.now() + DURATION_SEC * 1000;
  while (Date.now() < deadline) {
    burstReport.requests_sent++;
    try {
      const r = await fetch(`${GATEWAY}${LIST_PATH}?page_size=50&page=${(burstReport.requests_sent % 3) + 1}`, { headers: { cookie: actorCookie } });
      burstReport.responses_observed++;
      burstReport.status_counts[r.status] = (burstReport.status_counts[r.status] ?? 0) + 1;
      recordRequest(r.status);
    } catch (e) { burstReport.errors++; (burstReport.error_samples ??= []).length < 5 && burstReport.error_samples.push(String(e?.cause?.message ?? e?.message ?? e).slice(0, 120)); }
    await sleep(1000 * (0.8 + Math.random() * 0.4));
  }
  burstReport.scenario = { rate: "~1 azione/secondo jitter 20%, zero pause — il bot che si crede umano", duration_sec: DURATION_SEC };
}

async function burst() {
  if (SHAPE === "h3") return burstH3();
  if (SHAPE === "user") return burstUser();
  if (SHAPE === "smartbot") return burstSmartbot();
  burstReport.shape = "parallel-waves";
  burstReport.concurrency = WAVE_SIZE;
  for (let w = 0; w < WAVES; w++) {
    const jobs = [];
    for (let i = 0; i < WAVE_SIZE; i++) {
      burstReport.requests_sent++;
      const req = MODE === "authed"
        ? fetch(`${GATEWAY}${LIST_PATH}?page_size=50&page=${(i % 3) + 1}`, {
            headers: { cookie: actorCookie },
          })
        : fetch(`${GATEWAY}${LOGIN_PATH}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ username: "harness-probe", password: "wrong-on-purpose" }),
          });
      jobs.push(
        req.then((r) => {
          burstReport.responses_observed++;
          burstReport.status_counts[r.status] = (burstReport.status_counts[r.status] ?? 0) + 1;
        }).catch(() => { burstReport.errors++; })
      );
    }
    await Promise.all(jobs);
    await new Promise((r) => setTimeout(r, 800));
  }
}

/** H3 — la forma vera del burst legittimo (arch-security-detection :1106,
 *  useBulkActions.svelte.ts:107-132): loop paginato SEQUENZIALE await-per-pagina
 *  a velocita' macchina dentro il browser. concurrency 1 per costruzione;
 *  il rate emergente e' quello del round-trip fabric, mai inventato.
 *  Il loop copre l'intera finestra di misura — enumerazioni back-to-back come
 *  un operatore che esporta piu' entita' di fila. */
async function burstH3() {
  burstReport.shape = "h3-sequential-loop";
  burstReport.concurrency = 1;
  const gaps = [];
  let page = 1;
  const deadline = Date.now() + DURATION_SEC * 1000;
  while (Date.now() < deadline) {
    burstReport.requests_sent++;
    const t0 = Date.now();
    try {
      const r = await fetch(`${GATEWAY}${LIST_PATH}?page_size=50&page=${page}`, {
        headers: { cookie: actorCookie },
      });
      burstReport.responses_observed++;
      burstReport.status_counts[r.status] = (burstReport.status_counts[r.status] ?? 0) + 1;
      recordRequest(r.status);
    } catch (e) { burstReport.errors++; (burstReport.error_samples ??= []).length < 5 && burstReport.error_samples.push(String(e?.cause?.message ?? e?.message ?? e).slice(0, 120)); }
    gaps.push(Date.now() - t0);
    page = page % 3 + 1;
  }
  gaps.sort((a, b) => a - b);
  burstReport.round_trip_ms = {
    min: gaps[0] ?? null,
    median: gaps[Math.floor(gaps.length / 2)] ?? null,
    p90: gaps[Math.floor(gaps.length * 0.9)] ?? null,
    max: gaps[gaps.length - 1] ?? null,
  };
}

// --- C1 sampler + C3 aggregatore ---------------------------------------------
async function main() {
  const startedAt = Date.now();
  const redis = new RedisRaw();
  await redis.connect(REDIS_HOST, 6379);

  const keyState = new Map();
  const keysSeen = new Set();
  let consumptionEvents = 0;
  let sampling = true;

  const sampleTick = async () => {
    const keys = await redis.scanAll("primebrick:security_rate_limit:*");
    if (keys.length) {
      const values = await redis.cmd("MGET", ...keys);
      const now = Date.now() - startedAt;
      keys.forEach((key, i) => {
        const v = Number(values[i] ?? 0);
        keysSeen.add(key);
        const st = keyState.get(key);
        if (!st) keyState.set(key, { last: v, deltas: [] });
        else if (v > st.last) {
          consumptionEvents += v - st.last;
          st.deltas.push([now, v - st.last]);
          st.last = v;
        } else if (v < st.last) st.last = v;
      });
    }
  };

  if (MODE === "authed") await mintAndLogin();
  const sampler = (async () => { while (sampling) { try { await sampleTick(); } catch {} await new Promise((r) => setTimeout(r, 400)); } })();
  burstEpochStart = Date.now();
  const driver = burst();
  await new Promise((r) => setTimeout(r, DURATION_SEC * 1000));
  sampling = false;
  await Promise.allSettled([sampler, driver]);
  await sampleTick();
  redis.sock.end();
  if (MODE === "authed") await destroyActor();

  const parseKey = (key) => {
    const p = key.split(":");
    return { bucket_kind: p[2], traffic_class: p[3], route_pattern: p[4] };
  };
  const histograms = {};
  const edges = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  let windowObsTotal = 0;
  for (const [key, st] of keyState) {
    if (!st.deltas.length) continue;
    const { traffic_class, bucket_kind } = parseKey(key);
    const perBucket = new Map();
    for (const [t, d] of st.deltas) {
      const b = Math.floor(t / ANALYSIS_BUCKET_MS);
      perBucket.set(b, (perBucket.get(b) ?? 0) + d);
    }
    const h = (histograms[traffic_class] ??= { buckets: edges.map((e) => ({ le: e, count: 0 })).concat([{ le: "inf", count: 0 }]), window_observations: 0, peak_observed: 0, bucket_kinds: new Set() });
    h.bucket_kinds.add(bucket_kind);
    for (const count of perBucket.values()) {
      h.window_observations++;
      windowObsTotal++;
      h.peak_observed = Math.max(h.peak_observed, count);
      const idx = edges.findIndex((e) => count <= e);
      h.buckets[idx === -1 ? h.buckets.length - 1 : idx].count++;
    }
  }
  for (const h of Object.values(histograms)) h.bucket_kinds = [...h.bucket_kinds];

  const artifact = {
    generated_at: new Date().toISOString(),
    duration_sec: DURATION_SEC,
    actor_uuid: actorUuid,
    burst_started_at: new Date(burstEpochStart).toISOString(),
    burst_started_epoch_ms: burstEpochStart,
    denominator: {
      perimeter_covered: "classi traffico del consume post-auth sdk (auth-public/authed/internal) dietro gateway lancelot — microservizi dev fleet reale",
      perimeter_not_covered: "entity surface lancelot diretta (scoping ratificato piano :1695-1708); traffico organico (assente in dev); classi non guidate in questa corsa",
      traffic_type: MODE !== "authed"
        ? `guidato — burst auth-public: ${WAVES} ondate x ${WAVE_SIZE} richieste login a velocita' macchina, identita' singola (harness-probe)`
        : SHAPE === "h3"
          ? `guidato — h3 BOT PURO sequential: loop paginato await-per-request a velocita' macchina, enumerazioni back-to-back per tutta la finestra, attore effimero random-suffixed (${actorName ?? "?"})`
          : SHAPE === "user"
            ? `guidato — user X${X} umano realistico: navigate/paginate/sort con think-time divisi per X, bulk export burst macchina (enumerazione onesta fino a ultima pagina, 25 export di fila ~ volume tenant-10k) mai compresso, attore effimero random-suffixed (${actorName ?? "?"})`
            : SHAPE === "smartbot"
              ? `guidato — smartbot human-mimic: ~1 azione/secondo jittered zero pause vere — il bot AI-era che si crede umano, attore effimero random-suffixed (${actorName ?? "?"})`
              : `guidato — BOT PURO waves: ${WAVES} ondate x ${WAVE_SIZE} letture list paginate parallele, attore effimero random-suffixed (${actorName ?? "?"})`,
      measurement_window_sec: DURATION_SEC,
      analysis_bucket_ms: ANALYSIS_BUCKET_MS,
      windows_alignment: "finestre analitiche sintetiche 5s, NON allineate alle finestre redis — misurano la forma del rate, mai il conteggio assoluto di finestra",
      stack: "dev fleet reale — gateway lancelot host:3001, redis primebrick-redis condiviso",
      generated_at: new Date().toISOString(),
    },
    burst_report: { ...burstReport, mode: MODE, request_timeline: requestTimeline },
    cleanup: cleanupReport,
    totals: {
      consumption_events_observed: consumptionEvents,
      keys_observed: keysSeen.size,
      window_completions: windowObsTotal,
      keys_with_consumption: [...keyState.values()].filter((s) => s.deltas.length).length,
    },
    histograms,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(artifact, null, 2));
  console.log(`artifact scritto: ${OUT} — consumption_events=${consumptionEvents} keys=${keysSeen.size}`);
}
main().catch((e) => { console.error("harness error:", e.message); process.exit(1); });
