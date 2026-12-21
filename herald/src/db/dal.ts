/**
 * Dal gateway bootstrap for the herald microservice.
 *
 * The `Dal` gateway (from `@primebrick/dal-pg`) owns the `pg.Pool`, registers
 * type parsers (INT8 → bigint, NUMERIC → number), and sets `search_path` /
 * `statement_timeout` / `application_name` on every connection.
 *
 * `initDal()` is called once from `index.ts` at startup. Services call
 * `getDal()` (no args) wherever they need DB access — zero per-request
 * allocation, the singleton is reused.
 *
 * The library does NOT install `process.on(...)` handlers — graceful shutdown
 * is wired in `index.ts` (the consumer owns NATS, HTTP, Sentry, etc.).
 *
 * The env contract (DATABASE_URL only) is
 * enforced by assertDbEnv — the owned schema list is OWNED_SCHEMAS (`herald`).
 */
import { getDal, openFieldValue, type Dal } from "@primebrick/dal-pg";
import {
  assertDbEnv,
  wireEntityEventEmission,
  RedisMeshRootStore,
  MeshDekCustody,
  syncMeshFromInfra,
  anchorExistsPg, maxAnchorGenerationPg,
  getRedisClient,
  logger,
  extJsonStringify,
  wireRotationSweep,
} from "@primebrick/sdk";

/**
 * Owned PG schemas — [0] = the primary/owned schema. The single source
 * for initDal, createMicroservice({ schemas }), db:check tooling and
 * migration scripts. Add a schema ONLY when the service genuinely owns
 * more than one.
 */
export const OWNED_SCHEMAS = ["herald"] as const;

/** FLE mesh RAM view — module singleton: constructed with zero I/O in
 *  initDal so the custody port can ride the dal config, populated by
 *  `syncHeraldMesh()` after the factory boot wires the Redis cache
 *  (CRM/storage precedent). */
let meshStore: RedisMeshRootStore | null = null;
let custody: MeshDekCustody | null = null;

/** Service-internal FLE custody accessor — the same port instance injected
 *  into the Dal. Vertical compositions that must open a ciphertext for
 *  SERVER-SIDE consumption (the Brevo dispatch is the one sanctioned case:
 *  the provider API demands the plaintext secret) resolve the subject DEK
 *  through here. Never a wire concern: writeMode:"only" columns never
 *  leave PG on generic read paths regardless. */
export function getFieldKeyCustody(): MeshDekCustody {
  if (custody === null) throw new Error("herald custody accessed before initDal");
  return custody;
}

/** Open one FLE ciphertext for SERVER-SIDE consumption — the vertical escape
 *  composition for writeMode:"only" columns (S3 credential precedent: the
 *  value never leaves PG on generic read paths; the ONLY consumer is internal
 *  machine logic whose physics demands the plaintext — the provider API
 *  secret used to authenticate the dispatch). The plumbing lives here because
 *  this is the sanctioned low-level file (raw-query/getPool allowlist):
 *  service code composes semantics, never driver channels. The plaintext
 *  must NEVER leave the calling process. */
export async function openSecuredFieldForService(input: { subject: string; ciphertext: string }): Promise<string> {
  const dek = await getFieldKeyCustody().resolveDek({
    schema: "herald",
    subject: input.subject,
    execute: async (sql, params) => {
      // custody resolveDek execute port: infra-generated SQL executor, mirroring the storage sanctioned pattern (raw-query allowlisted file — .devin/check-standards.json)
      const r = await getDal().getPool().query(sql, params);
      return { rows: r.rows as unknown[] };
    },
  });
  return openFieldValue(dek, input.ciphertext);
}

export async function initDal(): Promise<void> {
  const { url } = await assertDbEnv();

  // FLE custody wiring (CRM precedent): the port is constructed I/O-free
  // and injected into the dal config — the write path resolves per-record
  // DEKs through it. The mesh store fills at sync time; until then every
  // secured write fails closed.
  meshStore = new RedisMeshRootStore();
  custody = new MeshDekCustody(meshStore);

  getDal({
    connectionString: url,
    schemas: [...OWNED_SCHEMAS],
    max: 10,
    statementTimeoutMs: 30000,
    applicationName: "primebrick-herald",
    fieldKeyCustody: custody,
  });

  await wireEntityEventEmission(getDal(), "herald");
}

/** FLE mesh boot sync — fills the mesh root store after the factory boot
 *  wired the Redis cache; secured writes fail closed until a sync succeeds.
 *  Idempotent and monotonic (CRM precedent). */
export async function syncHeraldMesh(): Promise<void> {
  const redis = getRedisClient();
  if (redis === null || meshStore === null) {
    logger.warn("herald mesh sync skipped — redis cache or mesh store unavailable", { tags: ["herald", "fle"] });
    return;
  }
  try {
    const outcome = await syncMeshFromInfra(meshStore, {
      redisGet: async (key) => redis.get(key),
      redisSetNx: async (key, value) => (await redis.set(key, value, { NX: true })) !== null,
      maxAnchorGeneration: () =>
        maxAnchorGenerationPg(async (sql, params) => {
          const r = await getDal().getPool().query(sql, params);
          return { rows: r.rows as unknown[] };
        }),
      anchorExists: () =>
        anchorExistsPg(async (sql, params) => {
          // mesh anchorExistsPg execute port: infra-generated SQL executor, mirroring the migration-engine sanctioned pattern (raw-query allowlisted file — .devin/check-standards.json)
          const r = await getDal().getPool().query(sql, params);
          return { rows: r.rows as unknown[] };
        }),
    });
    logger.info(`herald mesh sync complete: ${extJsonStringify(outcome)}`, { tags: ["herald", "fle"] });
  } catch (err) {
    logger.warn(`herald mesh sync failed: ${(err as Error).message}`, { tags: ["herald", "fle"] });
  }
}

export { getDal } from "@primebrick/dal-pg";

/**
 * `dalInfra()` — the canonical infra-only door to the Dal singleton
 * (health probes, config adapters, boot wiring). Same instance as
 * `getDal()` — named for role so lint can pin `getDal|initDal|resetDal`
 * to db/ + index.ts alone: a consumer calling getDal() directly is a
 * `dal-access` violation, a seam calling dalInfra() is declared infra.
 */
export function dalInfra(): Dal {
  return getDal();
}

/** Rotation sweep wiring — the piece-10 fork-C composition (boot self-heal
 *  + event-driven liveness) shared identically across every FLE owner
 *  service. Called once from onReady after the mesh boot sync; internal
 *  triggers are fire-and-forget convergence, never boot-blocking (mixed-
 *  generation reads are a legal steady state — piece 10.7). */
export async function wireHeraldRotationSweep(): Promise<void> {
  if (meshStore === null) return;
  await wireRotationSweep({
    schema: "herald",
    meshStore,
    execute: async (sql, params) => {
      // standards-exempt: getPool — rotation sweep executor port: infra custody seam mirroring the anchorExistsPg sanctioned pattern
      const r = await getDal().getPool().query(sql, params as never[]);
      return { rows: r.rows as Record<string, unknown>[] };
    },
    syncMesh: syncHeraldMesh,
  });
}
