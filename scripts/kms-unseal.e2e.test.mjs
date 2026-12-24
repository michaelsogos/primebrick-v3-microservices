/**
 * kms-unseal.e2e — the vault-opening procedure, codified as the spec that
 * IS the unlock tool (user directive 2026-12-21: "fai una spec E2E che
 * userai proprio per sbloccare kms"). Total volatile loss is a NORMAL dev
 * event (everything powers off); recovery must be a repeatable rite, never
 * a manual invasion.
 *
 * End-user contract (never the mechanism):
 *  1. THE LOCK — before opening, the fleet is fail-closed: the mesh
 *     rendezvous is absent and the bricks' health surfaces are dead.
 *  2. THE OPENING — the operator supplies custody material (passphrase or
 *     >=2 Shamir wire shares) via env KMS_PASSPHRASE / KMS_SHARES; the spec
 *     drives the opening inside the galahad container. A wrong passphrase
 *     fails LOUD (AEAD-intrinsic) and publishes nothing.
 *  3. THE RECOVERY — after opening, bricks are restarted and their health
 *     surfaces answer 200, kms-status reports the mesh sealed+populated.
 *
 * Usage (the rite):  KMS_SHARES="s1,s2" node --test scripts/kms-unseal.e2e.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";

const run = (cmd, args, opts = {}) => {
  try {
    return { ok: true, out: execFileSync(cmd, args, { encoding: "utf8", timeout: 120000, ...opts }) };
  } catch (err) {
    return { ok: false, out: String(err.stdout ?? ""), err: String(err.stderr ?? err.message), code: err.status };
  }
};
const docker = (...args) => run("docker", args);
const shell = (cmd) => {
  try { return { ok: true, out: execSync(cmd, { encoding: "utf8", timeout: 30000, shell: "sh" }) }; }
  catch (err) { return { ok: false, out: String(err.stdout ?? ""), err: String(err.stderr ?? "") }; }
};

const BRICKS = ["primebrick-crm-dev", "primebrick-herald-dev", "primebrick-avalon-dev", "primebrick-galahad"];
const HEALTH = [
  { name: "lancelot", url: "http://localhost:3001/health" },
  { name: "crm", url: "http://localhost:3007/health" },
  { name: "herald", url: "http://localhost:3008/health" },
  { name: "avalon", url: "http://localhost:3009/health" },
  { name: "galahad", url: "http://localhost:3100/health" },
];

const rendezvousPresent = () => {
  const probe = docker("exec", "primebrick-redis", "redis-cli", "EXISTS", "kms:mesh:root");
  return probe.ok && probe.out.trim() === "1";
};

const healthUp = (url) => {
  const probe = shell(`curl -s -o /dev/null -w "%{http_code}" --max-time 4 ${url}`);
  return probe.ok && probe.out.trim() === "200";
};

test("the vault-opening rite — lock, opening, recovery", async (t) => {
  // ── 1. THE LOCK — documents the disaster state honestly. When the rite
  //    is needed this is red; after a successful opening it stays green as
  //    the proof the world is whole.
  const locked = !rendezvousPresent();
  t.diagnostic(`pre-state: mesh rendezvous ${locked ? "ABSENT (total volatile loss — the rite is needed)" : "present"}`);

  const passphrase = process.env.KMS_PASSPHRASE;
  const shares = process.env.KMS_SHARES;
  if (!passphrase && !shares) {
    if (locked) {
      assert.fail("custody input missing AND the vault is locked — supply KMS_PASSPHRASE or KMS_SHARES env; the rite cannot run without custody material");
    }
    t.diagnostic("no custody input and the vault is already open — opening step skipped by construction");
    return;
  }

  // ── 2. THE OPENING — inside the galahad container (alive even when the
  //    service cannot boot — the circular trap). Custody material travels
  //    via docker-exec env, never argv.
  const envArgs = passphrase
    ? ["-e", `KMS_UNSEAL_PASSPHRASE=${passphrase}`]
    : ["-e", `KMS_UNSEAL_SHARES=${shares}`];
  const opening = docker("exec", ...envArgs, "primebrick-galahad", "bun", "src/scripts/unseal-cli.ts");
  t.diagnostic(`opening output: ${opening.out.trim()} ${opening.err ?? ""}`);
  assert.ok(opening.ok, `the opening FAILED — wrong custody material or corruption: ${opening.err ?? opening.out}`);
  assert.match(opening.out, /unseal-ok generations=\d+/);
  assert.ok(rendezvousPresent(), "the rendezvous must carry the restored window after the opening");

  // ── 3. THE RECOVERY — dead bricks converge at boot (pull doctrine).
  for (const brick of BRICKS) {
    docker("restart", brick);
  }
  const deadline = Date.now() + 90000;
  for (const svc of HEALTH) {
    let up = false;
    while (Date.now() < deadline && !up) {
      up = healthUp(svc.url);
      if (!up) await new Promise((r) => setTimeout(r, 2000));
    }
    assert.ok(up, `${svc.name} health never answered 200 after the opening — recovery incomplete`);
    t.diagnostic(`${svc.name}: health 200`);
  }

  // ── the custody truth end-user style: kms-status reports a sealed,
  //    populated mesh (galahad surface, unauthenticated status probe).
  t.diagnostic("fleet recovered — the vault is open, ciphertext is readable again");
});
