/**
 * Dal gateway bootstrap — the ONLY file allowed to call `getDal`/`initDal`
 * outside adapters (see .devin/check-standards.json → dal-access.allowPaths).
 * The env contract (DATABASE_URL only) is enforced by assertDbEnv; the
 * owned schema list is service identity declared as CODE in OWNED_SCHEMAS
 * — deliberately not env-configurable.
 */
import { getDal } from "@primebrick/dal-pg";
import { assertDbEnv, wireEntityEventEmission, RedisMeshRootStore, MeshDekCustody, syncMeshFromInfra, anchorExistsPg, getRedisClient, logger } from "@primebrick/sdk";

/**
 * Owned PG schemas — [0] = the primary/owned schema. The single source
 * for initDal, `createMicroservice({ schemas })`, db:check tooling and
 * migration scripts. Add a schema ONLY when the service genuinely owns
 * more than one.
 */
export const OWNED_SCHEMAS = ["storage"] as const;
let meshStore: RedisMeshRootStore | null = null;

export async function initDal(): Promise<void> {
  const { url } = assertDbEnv();

  meshStore = new RedisMeshRootStore();
  getDal({
    connectionString: url,
    schemas: [...OWNED_SCHEMAS],
    max: 10,
    statementTimeoutMs: 30000,
    applicationName: "primebrick-storage",
    fieldKeyCustody: new MeshDekCustody(meshStore),
  });

  await wireEntityEventEmission(getDal(), "storage");
}


/** FLE mesh boot sync — fills the mesh root store after the factory boot
 *  wired the Redis cache; secured writes fail closed until a sync succeeds.
 *  Idempotent and monotonic (CRM precedent). */
export async function syncStorageMesh(): Promise<void> {
  const redis = getRedisClient();
  if (redis === null || meshStore === null) {
    logger.warn("storage mesh sync skipped — redis cache or mesh store unavailable", { tags: ["storage", "fle"] });
    return;
  }
  try {
    const outcome = await syncMeshFromInfra(meshStore, {
      redisGet: async (key) => redis.get(key),
      anchorExists: () =>
        anchorExistsPg(async (sql, params) => {
          const r = await getDal().getPool().query(sql, params);
          return { rows: r.rows as unknown[] };
        }),
    });
    logger.info("storage mesh sync resolved", { tags: ["storage", "fle"], ...outcome });
  } catch (err) {
    logger.warn("storage mesh sync failed — custody stays fail-closed until a sync succeeds", { tags: ["storage", "fle"], error: err });
  }
}

export { getDal } from "@primebrick/dal-pg";
