/**
 * Dal gateway bootstrap for the crm microservice.
 * The env contract (DATABASE_URL only) is
 * enforced by assertDbEnv — the owned schema list is OWNED_SCHEMAS (`crm`).
 */
import { getDal, type Dal } from "@primebrick/dal-pg";
import {
  assertDbEnv,
  wireEntityEventEmission,
  RedisMeshRootStore,
  MeshDekCustody,
  syncMeshFromInfra,
  anchorExistsPg, maxAnchorGenerationPg,
  getRedisClient,
  wireRotationSweep,
} from "@primebrick/sdk";
import { logger } from "@primebrick/sdk";

/**
 * Owned PG schemas — [0] = the primary/owned schema. The single source
 * for initDal, createMicroservice({ schemas }), db:check tooling and
 * migration scripts. Add a schema ONLY when the service genuinely owns
 * more than one.
 */
export const OWNED_SCHEMAS = ["crm"] as const;

/** FLE mesh RAM view (piece 1/11) — module singleton: constructed with zero
 *  I/O in initDal so the custody port can ride the dal config, populated by
 *  `syncCrmMesh()` after the factory boot wires the Redis cache. */
let meshStore: RedisMeshRootStore | null = null;

export async function initDal(): Promise<void> {
  const { url } = await assertDbEnv();

  // FLE custody wiring (piece 4 Q4.3 ratified): the port is constructed
  // I/O-free and injected into the dal config — the write path resolves
  // per-record DEKs through it. The mesh store fills at sync time; until
  // then every secured write fails closed, exactly as F11.3 binds.
  meshStore = new RedisMeshRootStore();

  getDal({
    connectionString: url,
    schemas: [...OWNED_SCHEMAS],
    max: 10,
    statementTimeoutMs: 30000,
    applicationName: "primebrick-crm",
    fieldKeyCustody: new MeshDekCustody(meshStore),
  });

  await wireEntityEventEmission(getDal(), "crm");
}

/** Mesh boot sync — pull the rendezvous root + the PG-metadata anchor-seal
 *  fact into the RAM view. Best-effort by design (piece 1 economics): a
 *  failed sync never crashes the boot — non-secured traffic is untouched,
 *  secured writes keep failing closed until a sync succeeds. Idempotent
 *  and monotonic: safe to re-run on hint events. */
export async function syncCrmMesh(): Promise<void> {
  const redis = getRedisClient();
  if (redis === null || meshStore === null) {
    logger.warn("crm mesh sync skipped — redis cache or mesh store unavailable", { tags: ["crm", "fle"] });
    return;
  }
  try {
    const outcome = await syncMeshFromInfra(meshStore, {
      redisGet: async (key) => redis.get(key),
      redisSetNx: async (key, value) => (await redis.set(key, value, { NX: true })) !== null,
      maxAnchorGeneration: () =>
        maxAnchorGenerationPg(async (sql, params) => {
          // standards-exempt: getPool — mesh maxAnchorGenerationPg execute port: infra seam mirroring the migration-engine sanctioned pattern
          const r = await getDal().getPool().query(sql, params);
          return { rows: r.rows as unknown[] };
        }),
      anchorExists: () =>
        anchorExistsPg(async (sql, params) => {
          // standards-exempt: getPool — mesh anchorExistsPg execute port: infra seam mirroring the migration-engine sanctioned pattern
          const r = await getDal().getPool().query(sql, params);
          return { rows: r.rows as unknown[] };
        }),
    });
    logger.info("crm mesh sync resolved", { tags: ["crm", "fle"], ...outcome });
  } catch (err) {
    logger.warn("crm mesh sync failed — custody stays fail-closed until a sync succeeds", { tags: ["crm", "fle"], error: err });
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
export async function wireCrmRotationSweep(): Promise<void> {
  if (meshStore === null) return;
  await wireRotationSweep({
    schema: "crm",
    meshStore,
    execute: async (sql, params) => {
      // standards-exempt: getPool — rotation sweep executor port: infra custody seam mirroring the anchorExistsPg sanctioned pattern
      const r = await getDal().getPool().query(sql, params as never[]);
      return { rows: r.rows as Record<string, unknown>[] };
    },
    syncMesh: syncCrmMesh,
  });
}
