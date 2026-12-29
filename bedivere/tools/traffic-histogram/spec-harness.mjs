/**
 * SPEC — harness misura istogrammi rate-limit (slice 4).
 * End-user outcome: un artifact JSON di istogrammi prodoto da traffico REALE guidato
 * attraverso il gateway vivo, con denominatore di copertura dichiarato (dottrina VPAT).
 * Esecuzione: dentro il container di lane — `bun spec-harness.mjs` dalla sua directory.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

const OUT = "out/artifact-spec.json";
const results = [];
const check = (id, ok, detail) => { results.push({ id, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} ${id} — ${detail}`); };

// Act: run the harness end-to-end (short demonstration window)
let runError = null;
try {
  execFileSync("bun", ["harness.mjs", "--duration-sec", "20", "--burst-waves", "4", "--wave-size", "30", "--out", OUT], { cwd: import.meta.dirname, stdio: "pipe", timeout: 120000 });
} catch (e) { runError = e.message; }
check("S0-harness-runs", runError === null, runError === null ? "harness exit 0" : `harness fallito: ${String(runError).slice(0, 200)}`);

// S1 artifact exists and parses
let artifact = null;
try { artifact = JSON.parse(readFileSync(OUT, "utf8")); } catch {}
check("S1-artifact-json", artifact !== null, artifact ? "artifact esiste e parsa" : "artifact assente o non-JSON");

const denom = artifact?.denominator;
check("S2-denominator", !!(denom?.perimeter_covered && denom?.perimeter_not_covered && denom?.traffic_type && denom?.measurement_window_sec > 0 && denom?.generated_at),
  denom ? "denominatore completo (perimetro coperto/non coperto, tipo traffico, finestra)" : "denominatore assente/incompleto");

check("S3-histograms-present", !!(artifact?.histograms && Object.keys(artifact.histograms).length >= 1),
  artifact?.histograms ? `classi: ${Object.keys(artifact.histograms).join(",")}` : "nessun istogramma");

const br = artifact?.burst_report;
check("S4-burst-real", !!(br && br.requests_sent >= 100 && br.responses_observed >= 100),
  br ? `requests=${br.requests_sent} responses=${br.responses_observed} statuses=${JSON.stringify(br.status_counts ?? {})}` : "burst assente");

// S5 anti-vacuity CORE: redis consumption actually observed
check("S5-consumption-observed", !!(artifact?.totals && artifact.totals.consumption_events_observed > 0),
  artifact?.totals ? `consumption_events=${artifact.totals.consumption_events_observed} keys=${artifact.totals.keys_observed} windows=${artifact.totals.window_completions}` : "totals assenti");

// S6 histogram shape
const h0 = artifact?.histograms ? Object.values(artifact.histograms)[0] : null;
check("S6-histogram-shape", !!(h0 && Array.isArray(h0.buckets) && h0.buckets.length >= 5 && typeof h0.window_observations === "number"),
  h0 ? `buckets=${h0.buckets.length} window_obs=${h0.window_observations} peak=${h0.peak_observed}` : "forma assente");

const fails = results.filter((r) => !r.ok).length;
console.log(fails === 0 ? "SPEC GREEN" : `SPEC RED (${fails} fail)`);
process.exit(fails === 0 ? 0 : 1);
