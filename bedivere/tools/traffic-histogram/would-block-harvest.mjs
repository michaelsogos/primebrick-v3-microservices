/**
 * would-block-harvest — raccolta empirica degli eventi rate_limit_would_block
 * dai log del brick (TASK 22, security-lane).
 *
 * FONTE CANONICA (doc receipt piano TASK 22): rate-limit.ts:596-606 — in shadow
 * mode (enforce=false) ogni consume oltre soglia emette logger.warn con
 * security_event 'rate_limit_would_block' + user_key + retry_after_sec, e la
 * richiesta PASSA SEMPRE. La piattaforma non blocca mai davvero: la colonna
 * "bloccato dal 429" della tabella utente e' la ricostruzione empirica di cosa
 * SAREBBE successo in enforce — mai una simulazione, e' l'evento nativo del
 * limiter reale che legge la stessa config e lo stesso bucket Redis.
 *
 * CLOCK: i timestamp nei log sono del clock applicativo del container; la
 * timeline richieste e' del clock host Windows. Stessa macchina fisica —
 * skew misurato < 500ms (2026-12-28). Il matching after_requests usa
 * tolleranza +500ms dichiarata: a velocita' umana l'errore e' zero richieste,
 * a velocita' macchina al massimo poche unita' — mai decisivo perche' il
 * primo would-block cade sempre DENTRO un burst o dopo pause lunghe.
 */
import { spawnSync } from 'node:child_process';

const ANSI = /\[[0-9;]*m/g;

/** docker logs <container> --since <iso> — grezzo, ANSI stripped. */
export function readBrickLogs(container, sinceIso) {
  const r = spawnSync('docker', ['logs', container, '--since', sinceIso, '--timestamps=false'], {
    encoding: 'utf8', timeout: 60000, maxBuffer: 256 * 1024 * 1024,
  });
  return ((r.stdout ?? '') + (r.stderr ?? '')).replace(ANSI, '');
}

/** Discovery delle istanze vive del brick — la flotta dev porta piu' repliche
 *  dello stesso servizio (misurato 2026-12-28 sera: crm E crm-compliance della
 *  lane compliance, ENTRAMBE servono /svc/crm via service discovery lancelot).
 *  Il bucket redis e' condiviso ma gli EVENTI would-block nascono nei log
 *  dell'istanza che ha servito il consume — leggere un solo container e' cecita'
 *  di misura dimostrata: x3 iter3 ha emesso 139 eventi TUTTI in crm-compliance,
 *  il harvest crm-only aveva dichiarato MAI BLOCCATO (falso negativo). */
export function discoverBrickInstances(brick) {
  const r = spawnSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8', timeout: 10000 });
  const names = (r.stdout ?? '').split('\n').map((n) => n.trim()).filter(Boolean);
  return names.filter((n) => n === brick || n.startsWith(`${brick}-`));
}

/** Log concatenati di TUTTE le istanze del brick — gli eventi vengono
 *  riordinati per epoch dal consumer (harvestForActor prende il minimo). */
export function readBrickLogsAllInstances(brick, sinceIso) {
  const instances = discoverBrickInstances(brick);
  return {
    instances,
    text: instances.map((c) => readBrickLogs(c, sinceIso)).join('\n'),
  };
}

/** Parse dei blocchi would-block: ogni evento = riga timestamp con il messaggio
 *  seguita da righe indentate coi campi. Ritorna [{epoch_ms, user_key, retry_after_sec, route_pattern}]. */
export function parseWouldBlockEvents(logText) {
  const lines = logText.split('\n');
  const events = [];
  const headRe = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z)\s+warn\s+.*?rate-limit threshold exceeded in shadow mode/;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(headRe);
    if (!m) continue;
    const ev = { epoch_ms: Date.parse(m[1]) };
    for (let j = i + 1; j < Math.min(i + 10, lines.length); j++) {
      const l = lines[j];
      if (/^\d{4}-\d{2}-\d{2}T/.test(l)) break;
      const uk = l.match(/user_key:\s*'([^']+)'/);
      if (uk) ev.user_key = uk[1];
      const ra = l.match(/retry_after_sec:\s*(\d+)/);
      if (ra) ev.retry_after_sec = Number(ra[1]);
      const rp = l.match(/route_pattern:\s*'([^']+)'/);
      if (rp) ev.route_pattern = rp[1];
    }
    events.push(ev);
  }
  return events;
}

/** Harvest per un attore: primo would-block + conteggio totale eventi.
 *  timeline = [[offsetMs_da_burst_start, status], ...] dalla corsa.
 *  burstEpochStart = epoch ms dell'inizio burst sul clock HOST.
 *  Ritorna null se l'attore non ha mai superato la soglia — evidenza anche quella. */
export function harvestForActor({ events, actorUuid, timeline, burstEpochStart }) {
  const mine = events.filter((e) => e.user_key === actorUuid);
  if (!mine.length) return null;
  const first = mine.reduce((a, b) => (a.epoch_ms <= b.epoch_ms ? a : b));
  const TOLERANCE_MS = 500; // skew clock host/container misurato <500ms — dichiarato
  const afterRequests = timeline.filter(([off]) => burstEpochStart + off <= first.epoch_ms + TOLERANCE_MS).length;
  return {
    at_sec: Math.round(((first.epoch_ms - burstEpochStart) / 1000) * 10) / 10,
    after_requests: afterRequests,
    retry_after_sec: first.retry_after_sec ?? null,
    total_would_block_events: mine.length,
    route_pattern: first.route_pattern ?? null,
    matching: 'timestamp empirico evento log vs timeline richieste host, tolleranza +500ms per skew clock misurato — after_requests include la richiesta che ha esaurito il budget',
  };
}
