/**
 * DocsPackService — serves the BE's built documentation pack
 * (`dist/docs-pack/`, produced by `pnpm generate:docs` → SDK buildDocsPack).
 * Transport-agnostic: returns the formed payload, the controller serializes.
 *
 * node:fs dismissal: Bun.Glob scans the pack tree, Bun.file reads it — the
 * service is async by construction now (the single consumer is an async
 * route handler).
 */

import { parseDocsPackPayload, type DocsPackPayload, extJsonParse } from "@primebrick/sdk";
import { NotFoundError } from "../../http/api-errors.js";

interface BunGlobLike {
  scan(opts: { cwd: string; onlyFiles?: boolean }): AsyncIterable<string>;
}
interface BunFileLike {
  exists(): Promise<boolean>;
  text(): Promise<string>;
}
interface BunFsLike {
  Glob: new (pattern: string) => BunGlobLike;
  file(path: string): BunFileLike;
}
const bunFs = (globalThis as { Bun?: BunFsLike }).Bun;

function requireBunFs(): BunFsLike {
  if (!bunFs?.Glob || !bunFs.file) {
    throw new Error("Bun.Glob/Bun.file unavailable — lancelot requires the bun runtime");
  }
  return bunFs;
}

export class DocsPackService {
  constructor(private readonly packDir = `${process.cwd()}/dist/docs-pack`) {}

  async getPack(): Promise<DocsPackPayload> {
    const bun = requireBunFs();
    const manifestPath = `${this.packDir}/manifest.json`;
    const docsDir = `${this.packDir}/docs`;
    const manifestFile = bun.file(manifestPath);
    if (!(await manifestFile.exists())) {
      throw new NotFoundError("Docs pack not built — run `pnpm generate:docs`", {
        internal_code: "DOCS_PACK_NOT_BUILT",
      });
    }
    // parseDocsPackPayload strict-checks schema/bytes as numbers —
    // extJsonParse bigint-ifies them and would reject a valid pack.
    const manifest = extJsonParse(await manifestFile.text());
    const glob = new bun.Glob("**/*");
    const files: { path: string; content: string }[] = [];
    for await (const rel of glob.scan({ cwd: docsDir, onlyFiles: true })) {
      files.push({ path: rel.split("\\").join("/"), content: await bun.file(`${docsDir}/${rel}`).text() });
    }
    if (files.length === 0) {
      throw new NotFoundError("Docs pack not built — run `pnpm generate:docs`", {
        internal_code: "DOCS_PACK_NOT_BUILT",
      });
    }
    const openapiFile = bun.file(`${this.packDir}/openapi.json`);
    const openapi = (await openapiFile.exists()) ? await openapiFile.text() : undefined;
    return parseDocsPackPayload({ manifest, files, openapi });
  }
}
