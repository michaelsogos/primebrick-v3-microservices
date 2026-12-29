#!/usr/bin/env node
/**
 * deploy-service.mjs — produce a self-contained deployable dir for one
 * microservice via `pnpm deploy`.
 *
 * Usage:
 *   node scripts/deploy-service.mjs <service-dir-name>   # e.g. kay
 *
 * What it does:
 *   1. Builds the service (`pnpm --filter <pkg> run build` — full prebuild
 *      chain included, so a deployed artifact is always a verified one).
 *   2. Runs `pnpm deploy --prod` with workspace-package injection enabled
 *      at invocation time only (`--config.inject-workspace-packages=true`),
 *      so dev installs keep linked workspace deps while the deployed copy
 *      vendors them as real packages under `node_modules/.pnpm`.
 *   3. Emits to <primebrick>/temp/deploy-out/<service>/ — a build artifact,
 *      regenerated on demand; temp is purgeable by design.
 *
 * The deployed dir is the Docker build context:
 *   docker build -f primebrick-us-v3/<svc>/Dockerfile <primebrick>/temp/deploy-out/<svc>
 *
 * Requires the pnpm workspace to exist (deploy discovers it by walking up
 * for pnpm-workspace.yaml). When the workspace is retired and dependencies
 * become real versions, CI switches to a plain `pnpm install --prod` flow.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const service = process.argv[2];
if (!service) {
  console.error("usage: node scripts/deploy-service.mjs <service-dir-name>");
  process.exit(1);
}

const DEPLOY_CONTEXT_ENTRIES = [
  "package.json",
  "node_modules",
  "dist",
  "db-meta",
  "scripts",
  "docs",
  "templates",
  "fe",
  "THIRD-PARTY-NOTICES.md",
  "licensing-manifest.json",
  "licensing-sbom.spdx.json",
  "licenses",
];

// Brick-specific payload is optional: the fleet census measured 2026-12-27
// that only blaise ships a templates/ tree — requiring it universally made
// the deploy path fail for every other brick. COPY-when-present is the
// correct contract (syncDeployContextEntries already skips absent entries).
const OPTIONAL_CONTEXT_ENTRIES = new Set(["templates", "fe"]);

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// ─── Container self-forwarding (arch-dynamic-port-fabric R.20, user decision
// opzione 1) — the prebuild chain boots the brick (db:check) and brick config
// rows are container-shaped by design: infra coordinates like nats_url carry
// the docker-network DNS names that do not resolve on the host. The only
// correct place to run a prod build is INSIDE the infra network. When this
// script starts on the host it re-executes itself inside primebrick-buildbox
// with the workspace tree bind-mounted at its byte-identical virtiofs path
// (the dev-stack pattern) — same command, same output paths, zero host
// requirements beyond docker. BUILDBOX_HOST=1 forces the legacy host run
// (breaker-glass only — expect db:check to fail on container-shaped rows).
if (!existsSync("/.dockerenv") && process.env.BUILDBOX_HOST !== "1") {
  const treeRoot = dirname(repoRoot); // the primebrick/ dir holding every repo
  const posix = treeRoot.replace(/\\/g, "/");
  const drive = posix.match(/^([A-Za-z]):(.*)/);
  const virtiofsRoot = drive ? `/mnt/host/${drive[1].toLowerCase()}${drive[2]}` : posix;
  const virtioRepo = `${virtiofsRoot}/${repoRoot.split(/[\\/]/).pop()}`;
  const args = [
    "run", "--rm",
    "--network", process.env.BUILDBOX_NETWORK ?? "primebrick-infra-net",
    "-v", `${treeRoot}:${virtiofsRoot}:rw`,
    "-v", "primebrick-pnpm-store:/pnpm-store",
    "-w", virtioRepo,
    // the .npmrc store-dir carries the host-native path shape — inside the
    // container the same bytes live at the virtiofs mirror. pnpm honors
    // npm_config_* env over rc files.
    "-e", `npm_config_store_dir=/pnpm-store`,
    // db:check boots the brick and the brick's .env carries the HOST-shaped
    // loopback DATABASE_URL — inside the infra network the correct coordinate
    // is the postgres container. DATABASE_URL is one of the two sanctioned
    // env-sourced settings; the real env wins over dotenv by construction.
    "-e", "DATABASE_URL=postgres://primebrick:primebrick_dev@primebrick-postgres-18:5432/primebrick",
    "primebrick-buildbox:dev",
    "node", "scripts/deploy-service.mjs", service,
  ];
  console.log(`$ docker ${args.join(" ")}`);
  const r = spawnSync("docker", args, { stdio: "inherit" });
  process.exit(r.status ?? 1);
}

const serviceDir = join(repoRoot, service);
const pkgPath = join(serviceDir, "package.json");
if (!existsSync(pkgPath)) {
  console.error(`no package.json at ${pkgPath} — '${service}' is not a service dir`);
  process.exit(1);
}
const pkgName = JSON.parse(readFileSync(pkgPath, "utf-8")).name;

// Discover the pnpm workspace root — a sibling dir of this repo holding
// pnpm-workspace.yaml whose `packages:` globs reference this repo.
const reposParent = dirname(repoRoot);
const wsCandidates = readdirSync(reposParent, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => join(reposParent, d.name, "pnpm-workspace.yaml"))
  .filter((p) => existsSync(p) && readFileSync(p, "utf-8").includes(repoRoot.split(/[\\/]/).pop()));
// Lane worktrees (ws-*-wt) are linked git worktrees of the workspace repo
// and carry a byte-copy of its pnpm-workspace.yaml covering the same physical
// service dirs — the naive `length !== 1` check dies with a false ambiguity
// whenever a lane exists. The discriminator is deterministic: the canonical
// workspace is the MAIN git checkout (its `.git` is a directory), lanes are
// linked worktrees (`.git` is a pointer file). Artifacts are lane-invariant
// either way — injected workspace packages pin from the physical package.json
// files shared by every lane — so preferring the main checkout never changes
// the output, it only unbreaks the discovery.
const isMainGitCheckout = (yamlPath) => {
  const gitPath = join(dirname(yamlPath), ".git");
  return existsSync(gitPath) && statSync(gitPath).isDirectory();
};
let wsYaml;
if (wsCandidates.length === 1) {
  wsYaml = wsCandidates[0];
} else {
  const mains = wsCandidates.filter(isMainGitCheckout);
  if (mains.length === 1) {
    wsYaml = mains[0];
  } else {
    console.error(
      wsCandidates.length === 0
        ? "no sibling pnpm-workspace.yaml covering this repo — deploy requires the pnpm workspace"
        : `ambiguous workspace roots: ${wsCandidates.join(", ")}`,
    );
    process.exit(1);
  }
}
const wsRoot = dirname(wsYaml);

const outDir = join(dirname(wsRoot), "temp", "deploy-out", service);
if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });
mkdirSync(dirname(outDir), { recursive: true });

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const run = (args, cwd = wsRoot) => {
  console.log(`$ pnpm ${args.join(" ")}`);
  const r = spawnSync(pnpm, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

run(["--filter", pkgName, "run", "build"]);
run([
  "--config.inject-workspace-packages=true",
  "--filter", pkgName,
  "deploy", "--prod", outDir,
]);

rmSync(join(outDir, ".dockerignore"), { force: true });
syncDeployContextEntries(serviceDir, outDir);
pruneDeployContext(outDir);
normalizeNodeModulesLinks(join(outDir, "node_modules"), outDir, serviceDir);
assertDeployContext(outDir);

// pnpm deploy vendors node_modules but leaves `workspace:*` specifiers
// literal in the emitted package.json. Rewrite them to the pinned version
// of the injected package so the deployed manifest is truthful and
// installable on its own (npm publish path / lockfile-free install).
const deployedPkgPath = join(outDir, "package.json");
const deployedPkg = JSON.parse(readFileSync(deployedPkgPath, "utf-8"));
for (const [dep, spec] of Object.entries(deployedPkg.dependencies ?? {})) {
  if (!spec.startsWith("workspace:")) continue;
  const depPkgPath = join(outDir, "node_modules", dep, "package.json");
  const { version } = JSON.parse(readFileSync(depPkgPath, "utf-8"));
  deployedPkg.dependencies[dep] = version;
  console.log(`pinned ${dep} → ${version}`);
}
writeFileSync(deployedPkgPath, JSON.stringify(deployedPkg, null, 2) + "\n");

console.log(`\ndeployed → ${outDir}`);
console.log(`docker build -f primebrick-us-v3/${service}/Dockerfile ${outDir}`);

function syncDeployContextEntries(sourceDir, targetDir) {
  for (const rel of DEPLOY_CONTEXT_ENTRIES) {
    if (rel === "package.json" || rel === "node_modules") continue;
    const source = join(sourceDir, rel);
    if (!existsSync(source)) continue;
    const target = join(targetDir, rel);
    rmSync(target, { recursive: true, force: true });
    cpSync(source, target, { recursive: true });
  }
}

function pruneDeployContext(dir) {
  for (const entry of readdirSync(dir)) {
    if (DEPLOY_CONTEXT_ENTRIES.includes(entry)) continue;
    console.log(`removing ${entry} outside the runtime allowlist`);
    rmSync(join(dir, entry), { recursive: true, force: true });
  }
}

function normalizeNodeModulesLinks(nodeModulesDir, artifactDir, sourceDir) {
  const root = resolve(nodeModulesDir);
  const artifactRoot = resolve(artifactDir);
  const artifactPrefix = artifactRoot.endsWith(sep) ? artifactRoot : artifactRoot + sep;
  const sourceRoot = resolve(sourceDir);
  let normalized = 0;

  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        const target = readlinkSync(full);
        if (!isAbsolute(target)) continue;
        let absoluteTarget = resolve(target);
        if (absoluteTarget === sourceRoot) absoluteTarget = artifactRoot;
        if (absoluteTarget !== artifactRoot && !absoluteTarget.startsWith(artifactPrefix)) {
          console.error(`invalid deploy context: symlink ${full} points outside the artifact (${target})`);
          process.exit(1);
        }
        if (!existsSync(absoluteTarget)) {
          console.error(`invalid deploy context: symlink ${full} target does not exist (${target})`);
          process.exit(1);
        }
        const type = statSync(absoluteTarget).isDirectory() ? "dir" : "file";
        const rel = relative(dirname(full), absoluteTarget).split(sep).join("/");
        rmSync(full);
        symlinkSync(rel, full, type);
        normalized++;
      } else if (entry.isDirectory()) {
        walk(full);
      }
    }
  };

  walk(root);
  console.log(`normalized ${normalized} absolute node_modules symlinks`);
}

function assertDeployContext(dir) {
  for (const rel of DEPLOY_CONTEXT_ENTRIES) {
    if (OPTIONAL_CONTEXT_ENTRIES.has(rel)) continue;
    if (!existsSync(join(dir, rel))) {
      console.error(`invalid deploy context: missing ${rel} — Dockerfile expects COPY ${rel}`);
      process.exit(1);
    }
  }
  if (existsSync(join(dir, ".dockerignore"))) {
    console.error("invalid deploy context: .dockerignore survived — it can exclude COPY node_modules / COPY dist payload");
    process.exit(1);
  }
}
