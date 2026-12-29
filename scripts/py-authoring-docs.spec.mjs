/**
 * py-authoring-docs.spec.mjs — W-DOCS.1 end-user proof: the python authoring
 * documentation is TRUE by execution, never by reading. A brick author who
 * follows the guide gets the documented result — the spec executes what the
 * pages teach against the live dev stack, so the docs can never drift mute.
 *
 * Checks:
 *  1-5  the five spine pages exist with frontmatter and are registered in
 *       their repo's dev-guide _order.json (publication contract)
 *  6    EXEC — the dal-py getting-started python blocks, concatenated in
 *       order, run green inside the dev container against the dev database;
 *       the script's own assertions carry the documented outcomes
 *  7    COHERENCE — the boot stages the sdk anatomy page teaches match the
 *       implementation's stage constants (doc drifts => spec red)
 *  8    LINKS — relative links inside the spine pages resolve to real files
 *  9    PORTAL — the docs portal ingestion registry carries the three python
 *       library repos (publication wiring)
 *
 * Run: node scripts/py-authoring-docs.spec.mjs
 */

import { execSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const US = resolve(HERE, "..");
const CONSTELLATION = resolve(US, "..");
const DALPY = join(CONSTELLATION, "primebrick-v3-dal-py");
const SDKPY = join(CONSTELLATION, "primebrick-v3-sdk-py");
const DOCSPORTAL = "D:/git/primebrick/primebrick-v3-docs";

let pass = 0, fail = 0;
const failures = [];
function check(name, fn) {
  try {
    const r = fn();
    if (r === true) { pass++; console.log(`PASS ${name}`); }
    else { fail++; failures.push(name); console.log(`FAIL ${name}: ${r}`); }
  } catch (e) {
    fail++; failures.push(name); console.log(`FAIL ${name}: ${String(e.message || e).slice(0, 200)}`);
  }
}

function readPage(repoRoot, rel) {
  const p = join(repoRoot, rel);
  if (!existsSync(p)) return null;
  return readFileSync(p, "utf8");
}

function frontmatterOk(text) {
  return /^---\n[\s\S]*?title:.+\n[\s\S]*?description:.+\n---/.test(text);
}

function orderRegistered(repoRoot, pageSlug) {
  const orderPath = join(repoRoot, "docs", "dev-guide", "_order.json");
  if (!existsSync(orderPath)) return `_order.json assente in ${repoRoot}`;
  const order = JSON.parse(readFileSync(orderPath, "utf8"));
  return order.pages.includes(pageSlug) ? true : `${pageSlug} non registrato in _order.json`;
}

// ── 1-5 structural presence ─────────────────────────────────────────────
const SPINE = [
  ["journey", US, "docs/dev-guide/python-brick-authoring.mdx", "python-brick-authoring"],
  ["dal-getting-started", DALPY, "docs/dev-guide/getting-started.mdx", "getting-started"],
  ["dal-entities", DALPY, "docs/dev-guide/entities.mdx", "entities"],
  ["sdk-getting-started", SDKPY, "docs/dev-guide/getting-started.mdx", "getting-started"],
  ["sdk-anatomy", SDKPY, "docs/dev-guide/microservice-anatomy.mdx", "microservice-anatomy"],
];

for (const [label, repo, rel, slug] of SPINE) {
  check(`${label} esiste con frontmatter e registrata`, () => {
    const text = readPage(repo, rel);
    if (!text) return `pagina assente: ${rel} in ${repo}`;
    if (!frontmatterOk(text)) return `frontmatter mancante/incompleto in ${rel}`;
    return orderRegistered(repo, slug);
  });
}

// ── 6 EXEC — the getting-started python examples run green ──────────────
check("EXEC gli esempi python di dal-py getting-started girano nel dev container", () => {
  const text = readPage(DALPY, "docs/dev-guide/getting-started.mdx");
  if (!text) return "pagina assente — niente da eseguire";
  const blocks = [...text.matchAll(/```python\n([\s\S]*?)```/g)].map((m) => m[1]);
  if (blocks.length === 0) return "nessun blocco python nella pagina";
  const script = blocks.join("\n\n");
  // harness preamble — measurement scaffolding, not documentation content:
  // the lane dev container resolves the product libraries from the mounted
  // lane constellation (in production they are pip-installed in the image).
  const preamble =
    "import sys\n" +
    'sys.path.insert(0, "/mnt/host/d/git/primebrick/_lanes/py/primebrick-v3-dal-py/src")\n' +
    'sys.path.insert(0, "/mnt/host/d/git/primebrick/_lanes/py/primebrick-v3-core-py/src")\n';
  const out = execSync(
    `docker exec -i boilerplate-py python -`,
    { input: preamble + script, encoding: "utf8", timeout: 60000, stdio: ["pipe", "pipe", "pipe"] },
  );
  return /DOCS-PROBE-OK/.test(out) ? true : `output documentato assente: ${out.slice(0, 160)}`;
});

// ── 7 COHERENCE — anatomy stages match implementation ───────────────────
check("COHERENCE gli stadi boot documentati nell'anatomy matchano l'implementazione", () => {
  const text = readPage(SDKPY, "docs/dev-guide/microservice-anatomy.mdx");
  if (!text) return "pagina assente";
  const implPath = join(SDKPY, "src", "primebrick_sdk", "create_microservice.py");
  if (!existsSync(implPath)) return "create_microservice.py assente";
  const impl = readFileSync(implPath, "utf8");
  // the boot stages live in numbered implementation comments `# N. <title>`
  // (measured: create_microservice.py:78-317) — the anatomy page must carry
  // every stage title or the doc has drifted from the orchestrator.
  const implStages = [...impl.matchAll(/^\s*# (\d+)\. ([a-z][a-z -]+?)(?: —|\.[ \t]*$|[.,\n])/gm)].map((m) => m[2].trim().toLowerCase());
  if (implStages.length === 0) return "nessuno stadio numerato trovato nell'implementazione — convenzione cambiata, la spec va aggiornata";
  const docLow = text.toLowerCase();
  const missing = implStages.filter((s) => !docLow.includes(s));
  return missing.length === 0 ? true : `stadi implementati ma non documentati: ${missing.join(",")}`;
});

// ── 8 LINKS — relative links resolve ────────────────────────────────────
check("LINKS i link relativi nelle pagine spina risolvono a file reali", () => {
  const bad = [];
  for (const [label, repo, rel] of SPINE) {
    const text = readPage(repo, rel);
    if (!text) continue;
    const pageDir = dirname(join(repo, rel));
    for (const m of text.matchAll(/\]\(([^)]+)\)/g)) {
      const href = m[1];
      if (/^(https?:|mailto:|#|\/)/.test(href)) continue;
      const target = resolve(pageDir, href.split("#")[0]);
      if (!existsSync(target)) bad.push(`${label} -> ${href}`);
    }
  }
  return bad.length === 0 ? true : `link rotti: ${bad.slice(0, 3).join(" | ")}`;
});

// ── 9 PORTAL — ingestion wiring carries the python libraries ────────────
check("PORTAL repos.mjs del portale docs registra i tre repo python", () => {
  const p = join(DOCSPORTAL, "scripts", "repos.mjs");
  if (!existsSync(p)) return "repos.mjs non trovato nel portale";
  const text = readFileSync(p, "utf8");
  const missing = ["primebrick-v3-dal-py", "primebrick-v3-sdk-py", "primebrick-v3-core-py"].filter((r) => !text.includes(r));
  return missing.length === 0 ? true : `repo python non registrati: ${missing.join(",")}`;
});

console.log(`\npy-authoring-docs — PASS ${pass} FAIL ${fail}`);
if (failures.length) console.log("fallimenti:", failures.join(" | "));
process.exit(fail === 0 ? 0 : 1);
