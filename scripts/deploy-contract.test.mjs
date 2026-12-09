import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const deployScript = readFileSync(join(root, "scripts", "deploy-service.mjs"), "utf8");
const workflow = readFileSync(join(root, ".github", "workflows", "build-docker.yml"), "utf8");
const services = ["ai", "boilerplate", "crm", "emailsender", "job-handler", "webhook"];

test("deploy context construction cannot carry a poisonous legacy .dockerignore", () => {
  assert.match(deployScript, /rmSync\(join\(outDir, ["']\.dockerignore["']\)/);
  assert.match(deployScript, /assertDeployContext/);
  assert.match(deployScript, /COPY node_modules/);
  assert.match(deployScript, /DEPLOY_CONTEXT_ENTRIES/);
  assert.match(deployScript, /cpSync/);
  assert.match(deployScript, /normalizeNodeModulesLinks/);
  assert.match(deployScript, /readlinkSync/);
  assert.match(deployScript, /symlinkSync/);
  assert.match(deployScript, /artifactRoot/);
  assert.match(deployScript, /sourceRoot/);
  assert.match(deployScript, /forbidden|not allowed|outside the runtime allowlist/);
});

test("docker release CI builds from the pnpm deploy artifact, not the source directory", () => {
  assert.match(workflow, /matrix:[\s\S]*service: \[ai, boilerplate, crm, emailsender, job-handler, webhook\]/);
  assert.match(workflow, /primebrick-workspace\/pnpm-workspace\.yaml/);
  assert.match(workflow, /Verify release invariant[\s\S]{0,200}?working-directory: primebrick-us-v3/);
  assert.match(workflow, /node primebrick-us-v3\/scripts\/deploy-service\.mjs \$\{\{ matrix\.service \}\}/);
  assert.match(workflow, /context: \.\/temp\/deploy-out\/\$\{\{ matrix\.service \}\}/);
  assert.match(workflow, /file: \.\/primebrick-us-v3\/\$\{\{ matrix\.service \}\}\/Dockerfile/);
  assert.doesNotMatch(workflow, /context: \.\/emailsender/);
});

test("every service runtime Dockerfile carries runtime payload plus licensing artifacts", () => {
  for (const service of services) {
    const dockerfile = readFileSync(join(root, service, "Dockerfile"), "utf8");
    for (const line of [
      "COPY node_modules ./node_modules",
      "COPY dist ./dist",
      "COPY THIRD-PARTY-NOTICES.md licensing-manifest.json licensing-sbom.spdx.json ./",
      "COPY licenses ./licenses",
    ]) assert.ok(dockerfile.includes(line), `${service} missing ${line}`);
  }
});
