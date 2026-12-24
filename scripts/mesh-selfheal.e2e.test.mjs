/**
 * mesh-selfheal.e2e — the collective-memory contract, end-user truth:
 *
 *   "Redis loses kms:mesh:root WHILE services are alive → the collective
 *    memory republishes it at the first occasion → cold boot can adopt
 *    again — the platform never goes walking-dead again."
 *
 * Measured on the REAL dev stack because the contract only exists in the
 * real shared substrate. Safety by construction: the spec snapshots the
 * rendezvous payload first and restores it in `after` whatever happens —
 * the spec itself can never leave the platform unsealed.
 *
 * User directive 2026-12-21 (4th time): the mechanism was designed in the
 * ratified anatomy ("reactive self-heal al primo traffico") but never
 * implemented — verification proved it, implementation followed.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";

const REDIS_CONTAINER = "primebrick-redis";
const KEY = "kms:mesh:root";
const HEAL_BUDGET_MS = Number(process.env.HEAL_BUDGET_MS ?? 90_000); // watchdog interval is tens of seconds; this is generous

function redisGet() {
  const out = execSync(`docker exec ${REDIS_CONTAINER} redis-cli GET ${KEY}`, { encoding: "utf8" }).trim();
  return out.length > 0 ? out : null;
}
function redisDel() {
  execSync(`docker exec ${REDIS_CONTAINER} redis-cli DEL ${KEY}`, { encoding: "utf8" });
}
function redisSet(value) {
  // no quoting: the mesh payload format never carries spaces/shell metachars,
  // and cmd.exe passes single quotes LITERALLY (the RED-run restore corruption
  // measured in-session 2026-12-21 — quoted bytes are corrupted bytes).
  execSync(`docker exec ${REDIS_CONTAINER} redis-cli SET ${KEY} ${value}`, { encoding: "utf8" });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

let snapshot = null;
before(() => {
  snapshot = redisGet();
  assert.ok(snapshot, "precondition: the rendezvous must exist on a healthy platform");
});
after(() => {
  // the spec NEVER leaves the platform unsealed — whatever happened above
  if (!redisGet() && snapshot) redisSet(snapshot);
});

test("collective memory republishes the lost rendezvous within the heal budget, byte-identical", async () => {
  redisDel();
  assert.equal(redisGet(), null, "the loss is real — key gone");
  const deadline = Date.now() + HEAL_BUDGET_MS;
  let healed = null;
  while (Date.now() < deadline) {
    healed = redisGet();
    if (healed !== null) break;
    await sleep(3000);
  }
  assert.ok(healed, `collective memory must republish within ${HEAL_BUDGET_MS / 1000}s of the loss`);
  assert.equal(healed, snapshot, "republished payload must be byte-identical — same material, never new minting");
});
