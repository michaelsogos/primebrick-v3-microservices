/**
 * SPEC slice 5 — misura autenticata: la forma del traffico legittimo veloce (H3).
 * End-user outcome: un artifact che misura la raffica autenticata (bulk-operations shape)
 * attraverso il gateway reale, con consumo authed osservato in Redis, attore effimero
 * creato e distrutto — mai credenziali permanenti (dottrina setup-casdoor.ts:12-17).
 * Esecuzione: dentro il container — `bun spec-authed-harness.mjs` dalla sua directory.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const OUT = "out/artifact-authed-spec.json";
const results = [];
const check = (id, ok, detail) => { results.push({ id, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} ${id} — ${detail}`); };

let runError = null;
try {
  execFileSync("bun", ["harness.mjs", "--mode", "authed", "--duration-sec", "25", "--burst-waves", "4", "--wave-size", "25", "--out", OUT], { cwd: import.meta.dirname, stdio: "pipe", timeout: 150000 });
} catch (e) { runError = String(e.message).slice(0, 300); }
check("A0-harness-runs", runError === null, runError === null ? "harness exit 0" : `fallito: ${runError}`);

let artifact = null;
try { artifact = JSON.parse(readFileSync(OUT, "utf8")); } catch {}
check("A1-artifact-json", artifact !== null, artifact ? "artifact esiste e parsa" : "assente/non-JSON");

check("A2-denominator-authed", !!(artifact?.denominator?.traffic_type && artifact.denominator.traffic_type.includes("authed")),
  artifact?.denominator?.traffic_type?.slice(0, 90) ?? "assente");

const br = artifact?.burst_report;
const ok200 = br?.status_counts?.["200"] ?? 0;
check("A3-real-authed-traffic", !!(br && ok200 > 0 && br.responses_observed >= 80),
  br ? `responses=${br.responses_observed} 200=${ok200} statuses=${JSON.stringify(br.status_counts)}` : "burst assente");

const authed = artifact?.histograms?.authed;
check("A4-authed-consumption", !!(authed && authed.window_observations > 0 && artifact.totals.consumption_events_observed > 0),
  authed ? `window_obs=${authed.window_observations} peak=${authed.peak_observed} events=${artifact?.totals?.consumption_events_observed}` : "istogramma authed assente/vacuo");

check("A5-actor-cleanup", artifact?.cleanup?.actor_destroyed === true,
  artifact?.cleanup ? `destroyed=${artifact.cleanup.actor_destroyed} actor=${artifact.cleanup.actor_name ?? "?"}` : "cleanup assente");

const r429 = br?.status_counts?.["429"] ?? 0;
check("A6-no-wall-on-authed", r429 === 0, `429 nella raffica authed: ${r429} (premessa TIC: nessun enforcement attivo su authed)`);

const fails = results.filter((r) => !r.ok).length;
console.log(fails === 0 ? "SPEC GREEN" : `SPEC RED (${fails} fail)`);
process.exit(fails === 0 ? 0 : 1);
