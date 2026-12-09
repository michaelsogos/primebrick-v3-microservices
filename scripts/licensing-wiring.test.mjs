import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const services = ["ai", "boilerplate", "crm", "emailsender", "job-handler", "webhook"];

const artifactName = (service) => `us-${service}-docker`;
const expectedGenerateScript = (service) =>
  `bun ./node_modules/@primebrick/sdk/tools/licensing/cli.ts --lockfile ../../primebrick-workspace/pnpm-lock.yaml --importer ../primebrick-us-v3/${service} --artifact ${artifactName(service)} --os linux --cpu x64 --node-modules ../../primebrick-workspace/node_modules --out .`;

function servicePaths(service) {
  const dir = join(repoRoot, service);
  return {
    dir,
    packageJson: join(dir, "package.json"),
    dockerfile: join(dir, "Dockerfile"),
    notices: join(dir, "THIRD-PARTY-NOTICES.md"),
    manifest: join(dir, "licensing-manifest.json"),
    sbom: join(dir, "licensing-sbom.spdx.json"),
    licenses: join(dir, "licenses"),
  };
}

for (const service of services) {
  test(`${service}: build wiring generates licensing artifacts and Docker carries them`, () => {
    const paths = servicePaths(service);
    const pkg = JSON.parse(readFileSync(paths.packageJson, "utf8"));
    assert.equal(pkg.scripts["generate:licenses"], expectedGenerateScript(service));
    assert.match(pkg.scripts.prebuild, /(?:^|&&\s*)pnpm generate:licenses(?:\s*&&|$)/);

    const dockerfile = readFileSync(paths.dockerfile, "utf8");
    assert.match(dockerfile, /^COPY THIRD-PARTY-NOTICES\.md licensing-manifest\.json licensing-sbom\.spdx\.json \.\/$/m);
    assert.match(dockerfile, /^COPY licenses \.\/licenses$/m);
  });

  test(`${service}: committed end-user licensing artifacts are complete and coherent`, () => {
    const paths = servicePaths(service);
    for (const file of [paths.notices, paths.manifest, paths.sbom]) {
      assert.equal(existsSync(file), true, `${file} must exist`);
    }
    assert.equal(existsSync(paths.licenses), true, `${paths.licenses} must exist`);

    const manifest = JSON.parse(readFileSync(paths.manifest, "utf8"));
    assert.equal(manifest.artifact, artifactName(service));
    assert.equal(manifest.platform, "linux-x64");
    assert.ok(Array.isArray(manifest.packages), "manifest packages must be an array");
    assert.ok(manifest.packages.length > 0, "manifest packages must not be empty");
    assert.equal(manifest.counts.total, manifest.packages.length);

    const sbom = JSON.parse(readFileSync(paths.sbom, "utf8"));
    assert.equal(sbom.spdxVersion, "SPDX-2.3");
    assert.equal(sbom.dataLicense, "CC0-1.0");
    assert.equal(sbom.packages.length, manifest.packages.length);

    const notices = readFileSync(paths.notices, "utf8");
    assert.match(notices, new RegExp(`^# THIRD-PARTY NOTICES — ${artifactName(service)}$`, "m"));
    assert.match(notices, /^## All components$/m);

    const licenseTexts = readdirSync(paths.licenses).filter((name) => name.endsWith(".txt"));
    assert.ok(licenseTexts.length > 0, "at least one verbatim license text must be emitted");
  });
}

test("ai: the distributed artifact carries the LGPL compliance surface end-user visibly", () => {
  const paths = servicePaths("ai");
  const manifest = JSON.parse(readFileSync(paths.manifest, "utf8"));
  const sharpNative = manifest.packages.find(
    (pkg) => pkg.name === "@img/sharp-linux-x64" || pkg.name === "@img/sharp-libvips-linux-x64" || pkg.name === "@img/sharp-linuxmusl-x64" || pkg.name === "@img/sharp-libvips-linuxmusl-x64",
  );
  assert.ok(sharpNative, "ai linux-x64 closure must include the sharp native binary packages");
  assert.match(sharpNative.licenseConcluded, /LGPL-3\.0/);

  const licenseTexts = new Set(readdirSync(paths.licenses));
  assert.equal(licenseTexts.has("LGPL-3.0-or-later.txt"), true);
  assert.equal(licenseTexts.has("GPL-3.0-or-later.txt"), true);

  const notices = readFileSync(paths.notices, "utf8");
  assert.match(notices, /GNU Lesser General Public License|LGPL/i);
  assert.match(notices, /corresponding source/i);

  const referencedTexts = [...notices.matchAll(/`licenses\/([^`]+)`/g)].map((match) => match[1]);
  assert.ok(referencedTexts.length > 0, "notices must reference emitted license text files");
  for (const file of referencedTexts) {
    assert.equal(licenseTexts.has(file), true, `notices reference licenses/${file}, but that file was not emitted`);
  }
});
