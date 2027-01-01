/**
 * wave-6 driver — brick private-volume identity persistence (TS reference).
 *
 * Runs INSIDE the lane lancelot container against the real filesystem
 * semantics of the deployment geometry. Measures the wave-6 contract:
 *
 *   ts-write-read: a fresh state dir generates once, re-reads adopt — SAME
 *     fingerprint, flags generated-fresh then adopted-existing, mode 600;
 *   ts-race: 8 concurrent first-boot generations in one fresh dir converge
 *     to ONE identity (the replica semantics at the shared-filesystem layer);
 *   ts-corrupt: a corrupted identity file never throws — regenerated fresh,
 *     the file rewritten valid;
 *   ts-fallback: an impossible state dir degrades to ephemeral — never
 *     throws, two calls yield DIFFERENT fingerprints (ephemerality proof),
 *     flag ephemeral-fallback;
 *   ts-format: the file is self-describing versioned JSON — seed base64url
 *     32 bytes, fingerprint == sha256 hex of the raw public key;
 *   ts-xlang-stage: write the identity JSON into a redis staging key for the
 *     python probe (cross-language continuity proof).
 *
 * Emits one JSON row per scene on stdout ({scene, ok, ...}).
 * RELATIVE lane imports — the npm-cached @primebrick/sdk inside containers
 * is stale by construction (wave-3 harness lesson, ledger).
 */
import { mkdtempSync, writeFileSync, readFileSync, rmSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import net from "node:net";

const REDIS_HOST = process.env.REDIS_HOST ?? "redis";
const REDIS_PORT = Number(process.env.REDIS_PORT ?? 6379);

function row(scene: string, ok: boolean, extra: Record<string, unknown> = {}) {
  process.stdout.write(JSON.stringify({ scene, ok, ...extra }) + "\n");
}

/** Minimal dependency-free Redis command — RESP protocol, one command per
 *  connection (wave-5 harness precedent: zero deps inside containers). */
function redisCommand(...args: string[]): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: REDIS_HOST, port: REDIS_PORT });
    let buf = Buffer.alloc(0);
    const timeout = setTimeout(() => {
      sock.destroy();
      reject(new Error("redis timeout"));
    }, 8000);
    sock.on("connect", () => {
      const parts = [`*${args.length}\r\n`];
      for (const a of args) parts.push(`$${Buffer.byteLength(a)}\r\n${a}\r\n`);
      sock.write(parts.join(""));
    });
    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const text = buf.toString("utf8");
      if (text.startsWith("+OK") || text.startsWith("-")) {
        clearTimeout(timeout);
        sock.destroy();
        resolve(text.startsWith("+") ? "OK" : null);
      } else if (text.startsWith("$")) {
        const nl = text.indexOf("\r\n");
        const len = Number(text.slice(1, nl));
        if (len === -1) {
          clearTimeout(timeout);
          sock.destroy();
          resolve(null);
        } else if (buf.length >= nl + 2 + len + 2) {
          clearTimeout(timeout);
          sock.destroy();
          resolve(text.slice(nl + 2, nl + 2 + len));
        }
      }
    });
    sock.on("error", (e) => {
      clearTimeout(timeout);
      reject(e);
    });
  });
}

async function main() {
  const mode = process.argv[2] ?? "all";
  const fixedDir = process.argv[3];

  // dynamic import — the function under test may not exist yet (RED honest:
  // the import failure IS the measurement, caught per-scene below).
  let mod: any = null;
  let importError = "";
  try {
    mod = await import("../../primebrick-v3-sdk/src/brick/runtime-identity.js");
  } catch (e) {
    importError = String((e as Error)?.message ?? e);
  }
  const loadOrGenerate = mod?.loadOrGenerateRuntimeKeypair;
  const available = typeof loadOrGenerate === "function";

  if (!available) {
    for (const scene of ["ts-write-read", "ts-race", "ts-corrupt", "ts-fallback", "ts-format", "ts-xlang-stage"]) {
      row(scene, false, { error: `loadOrGenerateRuntimeKeypair unavailable: ${importError || "not exported"}` });
    }
    return;
  }

  if ((mode === "write" || mode === "read") && fixedDir) {
    const kp = await loadOrGenerate({ stateDir: fixedDir, moduleCode: "specbrick" });
    row(`ts-xproc-${mode}`, true, { fingerprint: kp.fingerprint, persistence: kp.persistence });
    return;
  }

  if (mode === "xlang-verify") {
    // reverse cross-language pass: load the PYTHON-written identity staged
    // in redis — the TS loader must adopt it and derive the same fingerprint.
    try {
      const staged = await redisCommand("GET", "spec:wave6:xlang:py-identity");
      const pyFp = await redisCommand("GET", "spec:wave6:xlang:py-fingerprint");
      if (!staged || !pyFp) {
        row("ts-reads-py", false, { error: "redis staging empty — python probe did not stage" });
      } else {
        const dir = mkdtempSync(join(tmpdir(), "w6-xv-"));
        writeFileSync(join(dir, "runtime-identity.json"), staged, "utf8");
        const kp = await loadOrGenerate({ stateDir: dir, moduleCode: "specbrick" });
        row("ts-reads-py", kp.fingerprint === pyFp && kp.persistence === "adopted-existing", {
          fpMatch: kp.fingerprint === pyFp,
          persistence: kp.persistence,
        });
        rmSync(dir, { recursive: true, force: true });
      }
    } catch (e) {
      row("ts-reads-py", false, { error: String((e as Error)?.message ?? e) });
    }
    return;
  }

  // ── ts-write-read
  try {
    const dir = mkdtempSync(join(tmpdir(), "w6-s1-"));
    const a = await loadOrGenerate({ stateDir: dir, moduleCode: "specbrick" });
    const b = await loadOrGenerate({ stateDir: dir, moduleCode: "specbrick" });
    const file = join(dir, "runtime-identity.json");
    const mode600 = existsSync(file) ? (statSync(file).mode & 0o777) === 0o600 : false;
    row("ts-write-read", a.fingerprint === b.fingerprint && mode600, {
      same: a.fingerprint === b.fingerprint,
      fpA: a.fingerprint.slice(0, 16),
      fpB: b.fingerprint.slice(0, 16),
      persA: a.persistence,
      persB: b.persistence,
      mode600,
    });
    rmSync(dir, { recursive: true, force: true });
  } catch (e) {
    row("ts-write-read", false, { error: String((e as Error)?.message ?? e) });
  }

  // ── ts-race — 8 concurrent first boots, one identity
  try {
    const dir = mkdtempSync(join(tmpdir(), "w6-s2-"));
    const results = await Promise.all(
      Array.from({ length: 8 }, () => loadOrGenerate({ stateDir: dir, moduleCode: "specbrick" })),
    );
    const distinct = new Set(results.map((r) => r.fingerprint));
    row("ts-race", distinct.size === 1, { distinct: distinct.size });
    rmSync(dir, { recursive: true, force: true });
  } catch (e) {
    row("ts-race", false, { error: String((e as Error)?.message ?? e) });
  }

  // ── ts-corrupt — never throws, regenerates, file rewritten valid
  try {
    const dir = mkdtempSync(join(tmpdir(), "w6-s3-"));
    await loadOrGenerate({ stateDir: dir, moduleCode: "specbrick" });
    writeFileSync(join(dir, "runtime-identity.json"), "GARBAGE{{{not json", "utf8");
    let threw = false;
    let second: any = null;
    try {
      second = await loadOrGenerate({ stateDir: dir, moduleCode: "specbrick" });
    } catch {
      threw = true;
    }
    const valid = !threw && second !== null;
    let rewrittenValid = false;
    try {
      JSON.parse(readFileSync(join(dir, "runtime-identity.json"), "utf8"));
      rewrittenValid = true;
    } catch {}
    row("ts-corrupt", valid && rewrittenValid, {
      threw,
      regenerated: valid ? second.fingerprint !== undefined : false,
      rewrittenValid,
    });
    rmSync(dir, { recursive: true, force: true });
  } catch (e) {
    row("ts-corrupt", false, { error: String((e as Error)?.message ?? e) });
  }

  // ── ts-fallback — impossible dir: ephemeral, never throws
  try {
    const impossible = "/proc/w6-impossible-readonly";
    let threw = false;
    let x: any = null;
    let y: any = null;
    try {
      x = await loadOrGenerate({ stateDir: impossible, moduleCode: "specbrick" });
      y = await loadOrGenerate({ stateDir: impossible, moduleCode: "specbrick" });
    } catch {
      threw = true;
    }
    const ephemeralProof = !threw && x && y && x.fingerprint !== y.fingerprint;
    row("ts-fallback", ephemeralProof && x?.persistence === "ephemeral-fallback", {
      threw,
      ephemeral: ephemeralProof,
      persistence: x?.persistence,
    });
  } catch (e) {
    row("ts-fallback", false, { error: String((e as Error)?.message ?? e) });
  }

  // ── ts-format — self-describing versioned JSON, coherent crypto
  try {
    const dir = mkdtempSync(join(tmpdir(), "w6-s5-"));
    const kp = await loadOrGenerate({ stateDir: dir, moduleCode: "specbrick" });
    const parsed = JSON.parse(readFileSync(join(dir, "runtime-identity.json"), "utf8"));
    const seedBytes = Buffer.from(parsed.seed_base64url ?? "", "base64url");
    const fpRecompute = createHash("sha256").update(Buffer.from(kp.publicKeyRaw)).digest("hex");
    row(
      "ts-format",
      parsed.version === 1 &&
        parsed.module_code === "specbrick" &&
        seedBytes.length === 32 &&
        parsed.key_fingerprint === fpRecompute &&
        typeof parsed.created_at === "string",
      {
        version: parsed.version,
        seedLen: seedBytes.length,
        fpCoherent: parsed.key_fingerprint === fpRecompute,
      },
    );
    // ── ts-xlang-stage — redis staging for the python probe
    try {
      await redisCommand("SET", "spec:wave6:xlang:ts-identity", readFileSync(join(dir, "runtime-identity.json"), "utf8"));
      await redisCommand("SET", "spec:wave6:xlang:ts-fingerprint", kp.fingerprint);
      row("ts-xlang-stage", true, { fingerprint: kp.fingerprint.slice(0, 16) });
    } catch (e) {
      row("ts-xlang-stage", false, { error: `redis staging: ${String((e as Error)?.message ?? e)}` });
    }
    rmSync(dir, { recursive: true, force: true });
  } catch (e) {
    row("ts-format", false, { error: String((e as Error)?.message ?? e) });
    row("ts-xlang-stage", false, { error: "format scene failed before staging" });
  }
}

main().catch((e) => row("driver-fatal", false, { error: String((e as Error)?.message ?? e) }));
