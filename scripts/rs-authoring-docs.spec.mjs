/**
 * rs-authoring-docs.spec.mjs — RS-H4 end-user proof: the rust authoring
 * documentation is TRUE by execution, never by reading. Mirror of the
 * python precedent (py-authoring-docs.spec.mjs) adapted to a compiled
 * language: the supreme check is not running doc snippets — it is that
 * the template an external author copies BUILDS in isolation against
 * nothing but the public crates.io registry.
 *
 * Checks:
 *  1 PAGE — docs/dev-guide/rust-brick-authoring.mdx exists with frontmatter
 *    and is registered in _order.json (publication contract)
 *  2 README — the boilerplate carries the operational clone procedure
 *    (rename enforcement documented — collision is physical, not ceremony)
 *  3 MANIFEST — the template consumes the PUBLISHED train: exact version
 *    pins on the three primebrick libs, zero `path =` for primebrick crates
 *    (an external author has no sibling checkouts — path deps would be a
 *    dead template by construction)
 *  4 DOCKERFILE — self-contained: zero constellation COPYs, the build
 *    resolves from the registry inside the image
 *  5 LINKS — relative links in the authoring page resolve to real files
 *  6 EXEC — the supreme proof: a fresh copy of the template sources is
 *    docker-copied into an isolated rust container (NO lane mounts, NO
 *    sibling repos — path deps physically cannot resolve there) and
 *    `cargo build --release --locked` runs green against the public
 *    registry. The documentation is true by execution.
 *
 * Run: node scripts/rs-authoring-docs.spec.mjs   (host, dev machine)
 */
import { readFileSync, existsSync, mkdirSync, cpSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync, createHash } from "node:crypto";

const HERE = dirname(fileURLToPath(import.meta.url));
const US = resolve(HERE, "..");
const BOILERPLATE = join(US, "rs-boilerplate");

let pass = 0, fail = 0;
const failures = [];
function check(name, fn) {
  try {
    const r = fn();
    if (r === true) { pass++; console.log(`PASS ${name}`); }
    else { fail++; failures.push(name); console.log(`FAIL ${name}: ${r}`); }
  } catch (e) {
    fail++; failures.push(name); console.log(`FAIL ${name}: ${String(e.message || e).slice(0, 250)}`);
  }
}

// ── 1 PAGE ──────────────────────────────────────────────────────────────
check("1 PAGE rust-brick-authoring.mdx esiste con frontmatter e registrata in _order.json", () => {
  const p = join(US, "docs", "dev-guide", "rust-brick-authoring.mdx");
  if (!existsSync(p)) return "pagina assente";
  const text = readFileSync(p, "utf8");
  // EOL-blind: the repo stores LF but Windows checkouts materialize CRLF —
  // the documentation truth never depends on the spelling (same doctrine as
  // the migration patch hashes).
  if (!/^---\r?\n[\s\S]*?title:.+\r?\n[\s\S]*?description:.+\r?\n---/.test(text)) return "frontmatter mancante/incompleto";
  const order = JSON.parse(readFileSync(join(US, "docs", "dev-guide", "_order.json"), "utf8"));
  return order.pages.includes("rust-brick-authoring") ? true : "non registrata in _order.json";
});

// ── 2 README ────────────────────────────────────────────────────────────
check("2 README il boilerplate porta la procedura operativa di clone", () => {
  const p = join(BOILERPLATE, "README.md");
  if (!existsSync(p)) return "README.md assente — la procedura di clone non esiste";
  const text = readFileSync(p, "utf8").toLowerCase();
  if (!text.includes("rename") && !text.includes("rinominare")) return "la procedura non documenta il rename enforcement";
  if (!text.includes("citizenship")) return "la procedura non documenta la verifica citizenship";
  return true;
});

// ── 3 MANIFEST ──────────────────────────────────────────────────────────
check("3 MANIFEST il template consuma il treno pubblicato — pin esatti, zero path deps primebrick", () => {
  const text = readFileSync(join(BOILERPLATE, "Cargo.toml"), "utf8");
  for (const lib of ["primebrick-core", "primebrick-dal-pg", "primebrick-sdk"]) {
    const line = text.split("\n").find((l) => l.trimStart().startsWith(lib + " ") || l.trimStart().startsWith(lib + "="));
    if (!line) return `${lib} assente dal manifest`;
    if (line.includes("path")) return `${lib} consuma ancora path deps — il template e' morto per un autore esterno`;
    if (!/version\s*=\s*"=\d+\.\d+\.\d+"/.test(line)) return `${lib} senza pin esatto =x.y.z`;
  }
  return true;
});

// ── 4 DOCKERFILE ────────────────────────────────────────────────────────
check("4 DOCKERFILE self-contained — zero COPY di costellazione, risoluzione dal registro", () => {
  const text = readFileSync(join(BOILERPLATE, "Dockerfile"), "utf8");
  const copies = text.split("\n").filter((l) => /^\s*COPY\s+primebrick-v3|^COPY\s+primebrick-decimal/.test(l));
  if (copies.length) return `COPY costellazione ancora presenti: ${copies[0].trim()}`;
  if (!/cargo build/.test(text)) return "nessun cargo build nel Dockerfile";
  return true;
});

// ── 5 LINKS ─────────────────────────────────────────────────────────────
check("5 LINKS i link relativi della pagina risolvono a file reali", () => {
  const p = join(US, "docs", "dev-guide", "rust-brick-authoring.mdx");
  if (!existsSync(p)) return "pagina assente — niente da verificare";
  const text = readFileSync(p, "utf8");
  const pageDir = dirname(p);
  const bad = [];
  for (const m of text.matchAll(/\]\(([^)]+)\)/g)) {
    const href = m[1];
    if (/^(https?:|mailto:|#|\/)/.test(href)) continue;
    if (!existsSync(resolve(pageDir, href.split("#")[0]))) bad.push(href);
  }
  return bad.length === 0 ? true : `link rotti: ${bad.slice(0, 3).join(" | ")}`;
});

// ── 6 EXEC — the supreme proof: the template builds in isolation ────────
check("6 EXEC copia fresca del template compila in isolamento contro il solo registro pubblico", () => {
  // Stage a fresh copy of the template sources — exactly what an external
  // author clones. Inside the lane temp dir; cleaned after.
  const stage = join(US, "temp", "rs-h4-template-isolation");
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  cpSync(join(BOILERPLATE, "Cargo.toml"), join(stage, "Cargo.toml"));
  cpSync(join(BOILERPLATE, "Cargo.lock"), join(stage, "Cargo.lock"));
  cpSync(join(BOILERPLATE, "src"), join(stage, "src"), { recursive: true });
  // The isolated container: rust pinnato, lane sources NOWHERE — only this
  // stage dir is mounted. Path deps physically cannot resolve; only the
  // public registry can satisfy the build. Cache volumes shared with the
  // lane for time, never for content truth (they carry no primebrick
  // artifacts — those resolve fresh from crates.io and the versions are
  // pinned in the lock).
  const r = spawnSync("docker", [
    "run", "--rm",
    "-v", `${stage.replace(/\\/g, "/")}:/template:ro`,
    "-v", "primebrick-rs-cargo-registry:/usr/local/cargo/registry",
    "-v", "primebrick-rs-cargo-git:/usr/local/cargo/git",
    "-v", "primebrick-rs-chain-targets:/target",
    "-e", "CARGO_TARGET_DIR=/target/rs-h4-isolation",
    "-w", "/",
    "--entrypoint", "sh",
    "primebrick-v3-sdk-rs:dev",
    "-c", "cp -r /template /work && cd /work && cargo build --release --locked > /tmp/build.log 2>&1; rc=$?; tail -8 /tmp/build.log; echo BUILD_RC=$rc",
  ], { encoding: "utf8", timeout: 1_800_000 });
  const out = (r.stdout ?? "") + (r.stderr ?? "");
  rmSync(stage, { recursive: true, force: true });
  if (/error\[|error:|failed to resolve|no matching package|does not exist/i.test(out)) {
    return `build isolato rotto: ${out.split("\n").filter((l) => /error/i.test(l)).slice(0, 2).join(" | ").slice(0, 200)}`;
  }
  if (!out.includes("BUILD_RC=0")) {
    return `build non completato: ${out.slice(-200)}`;
  }
  return true;
});

// ── 7 EXEC-RESIGN — the shipped signer actually signs ───────────────────
// The README documents `cargo run --bin db-meta-resign` as the re-signing
// procedure — documentation truth is execution truth. The proof runs the
// bin against a SCRATCH copy of db-meta (the citizen's real provenance is
// never touched) keyed with a throwaway node-generated ed25519 pair, then
// asserts structure byte-honestly: per-patch hashes recomputed in node over
// EOL-normalized text, key_id carried forward, fresh signature. The
// cryptographic sign/verify convergence of the underlying primitives is
// conformance-measured at library level in fabric-spec — what is proven
// here is the bin's own composition: enumeration, key loading, field
// preservation, output writing.
check("7 EXEC-RESIGN il firmatario ri-firma davvero una copia scratch di db-meta", () => {
  const stage = join(US, "temp", "rs-h4-resign-proof");
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  cpSync(join(BOILERPLATE, "Cargo.toml"), join(stage, "Cargo.toml"));
  cpSync(join(BOILERPLATE, "Cargo.lock"), join(stage, "Cargo.lock"));
  cpSync(join(BOILERPLATE, "src"), join(stage, "src"), { recursive: true });
  cpSync(join(BOILERPLATE, "db-meta"), join(stage, "db-meta"), { recursive: true });
  // throwaway pair — node exports the same PKCS8-DER base64 the dal-pg
  // signer consumes. Fixture material, never real key custody.
  const { privateKey } = generateKeyPairSync("ed25519");
  const pkcs8b64 = privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
  writeFileSync(join(stage, "db-meta", ".signing-key"), pkcs8b64 + "\n");
  // expected hashes recomputed node-side over EOL-normalized text
  const expected = {};
  for (const f of readdirSync(join(stage, "db-meta", "patches")).filter((x) => x.endsWith(".sql")).sort()) {
    const text = readFileSync(join(stage, "db-meta", "patches", f), "utf8").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    expected[f.replace(/\.sql$/, "")] = createHash("sha256").update(text, "utf8").digest("hex");
  }
  const before = JSON.parse(readFileSync(join(stage, "db-meta", "MANIFEST.json"), "utf8"));
  // the stage mounts RW and the run executes in it directly: cargo writes
  // only into the /target volume (--locked never rewrites the lockfile),
  // the resigner rewrites db-meta/MANIFEST.json in place — the honest
  // single channel, exactly what an author does in a clone.
  const r = spawnSync("docker", [
    "run", "--rm",
    "-v", `${stage.replace(/\\/g, "/")}:/work`,
    "-v", "primebrick-rs-cargo-registry:/usr/local/cargo/registry",
    "-v", "primebrick-rs-cargo-git:/usr/local/cargo/git",
    "-v", "primebrick-rs-chain-targets:/target",
    "-e", "CARGO_TARGET_DIR=/target/rs-h4-isolation",
    "-w", "/work",
    "--entrypoint", "sh",
    "primebrick-v3-sdk-rs:dev",
    "-c", "cargo run --release --locked --bin db-meta-resign > /tmp/resign.log 2>&1; rc=$?; tail -3 /tmp/resign.log; echo RESIGN_RC=$rc",
  ], { encoding: "utf8", timeout: 900_000 });
  const out = (r.stdout ?? "") + (r.stderr ?? "");
  if (!out.includes("RESIGN_RC=0")) {
    rmSync(stage, { recursive: true, force: true });
    return `resign fallito: ${out.slice(-180)}`;
  }
  const after = JSON.parse(readFileSync(join(stage, "db-meta", "MANIFEST.json"), "utf8"));
  rmSync(stage, { recursive: true, force: true });
  for (const [name, hash] of Object.entries(expected)) {
    if (after.patches?.[name] !== hash) return `hash patch ${name} diverso dal ricalcolo node`;
  }
  if (after.key_id !== before.key_id) return "key_id non preservato";
  if (!after.signature || after.signature === before.signature) return "firma assente o non ri-emessa";
  if (!/^\d{4}-\d{2}-\d{2}T/.test(after.issued_at ?? "")) return "issued_at non ISO";
  return true;
});

console.log(`\nrs-authoring-docs — PASS ${pass} FAIL ${fail}`);
if (failures.length) console.log("fallimenti:", failures.join(" | "));
process.exit(fail === 0 ? 0 : 1);
