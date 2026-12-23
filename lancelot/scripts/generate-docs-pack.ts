/**
 * Builds dist/docs-pack for Lancelot (the system brick):
 *   1. regenerates the metadata-derived pages into docs/user-guide/generated/
 *   2. copies docs/user-guide verbatim into the pack (SDK buildDocsPack)
 *   3. emits the committed docs/openapi.json artifact — the merged spec
 *      (hand-written paths + generated entity-CRUD paths), the same
 *      object /api/v1/openapi.json serves. The public docs site steals
 *      that artifact into its API catalog as the system brick spec.
 * Run via `pnpm generate:docs`.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildDocsPack } from "@primebrick/sdk";
import { generateReferenceDocs } from "./generate-reference-docs.js";
import { mergedOpenApiSpec } from "../src/openapi/spec.js";
import { organizationsRouter } from "../src/controllers/http/auth/organizations.router.js";
import { roleMappingsRouter } from "../src/controllers/http/auth/role-mappings.router.js";
import { teamMembersRouter } from "../src/controllers/http/auth/team-members.router.js";
import { teamsRouter } from "../src/controllers/http/auth/teams.router.js";
import { userProfilesRouter } from "../src/controllers/http/auth/user-profiles.router.js";

await generateReferenceDocs(join(process.cwd(), "docs", "user-guide", "reference"));

// Constructing the entity routers registers their generated CRUD paths
// in the spec registry collectEntitySpecPaths() reads — the same
// registrations boot performs, without mounting or serving anything.
organizationsRouter();
roleMappingsRouter();
teamMembersRouter();
teamsRouter();
userProfilesRouter();

const spec = mergedOpenApiSpec();
writeFileSync(
  join(process.cwd(), "docs", "openapi.json"),
  `${JSON.stringify(spec, null, 2)}\n`,
  "utf-8",
);
console.log(
  `openapi artifact: docs/openapi.json (${Object.keys(spec.paths as object).length} paths)`,
);

const manifest = await buildDocsPack({
  repo: "backend",
  docsDir: "docs/user-guide",
  outDir: "dist/docs-pack",
  openapi: spec,
});
console.log(`docs pack built: ${manifest.files.length} files${manifest.has_openapi ? " + openapi" : ""} → dist/docs-pack`);
