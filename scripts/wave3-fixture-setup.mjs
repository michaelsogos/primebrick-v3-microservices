/**
 * wave3-fixture-setup — builds the fixture world for the wave-3 enrollment
 * spec, INSIDE the lane container (doctrine: no host execution). Uses the
 * REAL wave-2 authoring tool end-to-end: keygen writes the canonical
 * custody files, sign walks and hashes the tree — the spec measures the
 * platform exactly as an author would drive it.
 *
 * Fixture actors:
 *   spec-author-a — the trusted author (will be seeded in the registry)
 *   spec-author-b — the untrusted attacker-author (never seeded)
 * Fixture trees:
 *   specbrick  — signed by A, will be installed → the genuine brick
 *   evilbrick  — signed by B → genuine signature, untrusted author
 *   ghostbrick — signed by A but NEVER installed → trusted author, no install
 *
 * Keys live in the scratch key home (PRIMEBRICK_KEY_HOME override) — hermetic,
 * they die with the scratch in teardown. Everything is fixture material.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const LANE = "/mnt/host/d/git/primebrick/_lanes/py";
const SCRATCH = `${LANE}/.scratch-wave3`;
const KEY_HOME = `${SCRATCH}/keys`;
const CLI = `${LANE}/primebrick-v3-sdk/src/cli/primebrick-brick.ts`;

function brickCli(args) {
  return execFileSync("bun", [CLI, ...args], {
    encoding: "utf8",
    env: { ...process.env, PRIMEBRICK_KEY_HOME: KEY_HOME },
  });
}

function makeTree(code, files) {
  const dir = `${SCRATCH}/trees/${code}`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const p = join(dir, rel);
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, content);
  }
  return dir;
}

function main() {
  rmSync(SCRATCH, { recursive: true, force: true });
  mkdirSync(KEY_HOME, { recursive: true });

  // keygen — real tool, hermetic home
  const kgA = brickCli(["keygen", "--key-id", "spec-author-a"]);
  const kgB = brickCli(["keygen", "--key-id", "spec-author-b"]);
  const fpA = kgA.match(/fingerprint:\s*([0-9a-f]+)/)?.[1];
  const fpB = kgB.match(/fingerprint:\s*([0-9a-f]+)/)?.[1];
  if (!fpA || !fpB) throw new Error("keygen output missing fingerprints");

  // trees — small but non-trivial: entrypoint + lib + config
  const trees = {
    specbrick: makeTree("specbrick", {
      "dist/index.js": "// specbrick entrypoint — the genuine fixture brick\nconsole.log('specbrick');\n",
      "dist/lib/core.js": "// specbrick core lib\nexport const x = 1;\n",
      "config/default.json": '{"feature": true}\n',
      "Dockerfile": "FROM scratch\n",
    }),
    evilbrick: makeTree("evilbrick", {
      "dist/index.js": "// evilbrick — genuine signature, untrusted author\nconsole.log('evil');\n",
      "Dockerfile": "FROM scratch\n",
    }),
    ghostbrick: makeTree("ghostbrick", {
      "dist/index.js": "// ghostbrick — trusted author, never installed\nconsole.log('ghost');\n",
      "Dockerfile": "FROM scratch\n",
    }),
  };

  // sign — real tool, one signer per fixture actor
  brickCli(["sign", "--dir", trees.specbrick, "--key-id", "spec-author-a", "--brick-code", "specbrick", "--brick-name", "Spec Brick", "--brick-version", "1.0.0", "--author", "spec-author-a", "--issued-at", "2026-12-30T00:00:00.000Z"]);
  brickCli(["sign", "--dir", trees.evilbrick, "--key-id", "spec-author-b", "--brick-code", "evilbrick", "--brick-name", "Evil Brick", "--brick-version", "1.0.0", "--author", "spec-author-b", "--issued-at", "2026-12-30T00:00:00.000Z"]);
  brickCli(["sign", "--dir", trees.ghostbrick, "--key-id", "spec-author-a", "--brick-code", "ghostbrick", "--brick-name", "Ghost Brick", "--brick-version", "1.0.0", "--author", "spec-author-a", "--issued-at", "2026-12-30T00:00:00.000Z"]);

  // verify round-trip through the real tool — the fixture itself must be sound
  for (const t of Object.values(trees)) brickCli(["verify", "--dir", t]);

  const out = {
    author_a_fingerprint: fpA,
    author_b_fingerprint: fpB,
    trees,
    manifests: Object.fromEntries(
      Object.entries(trees).map(([k, d]) => [k, `${d}/brick-manifest.json`]),
    ),
  };
  writeFileSync(`${SCRATCH}/fixture.json`, JSON.stringify(out, null, 2));
  console.log("FIXTURE_READY");
  console.log(JSON.stringify(out));
}

main();
