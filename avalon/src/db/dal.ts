/**
 * Dal gateway bootstrap — the ONLY file allowed to call `getDal`/`initDal`
 * outside adapters (see .devin/check-standards.json → dal-access.allowPaths).
 * The env contract (DATABASE_URL only) is enforced by assertDbEnv; the
 * owned schema list is service identity declared as CODE in OWNED_SCHEMAS
 * — deliberately not env-configurable.
 */
import { getDal, openFieldValue } from "@primebrick/dal-pg";
import { assertDbEnv, wireEntityEventEmission, RedisMeshRootStore, MeshDekCustody, syncMeshFromInfra, anchorExistsPg, maxAnchorGenerationPg, getRedisClient, logger, wireRotationSweep } from "@primebrick/sdk";

/**
 * Owned PG schemas — [0] = the primary/owned schema. The single source
 * for initDal, `createMicroservice({ schemas })`, db:check tooling and
 * migration scripts. Add a schema ONLY when the service genuinely owns
 * more than one.
 */
export const OWNED_SCHEMAS = ["avalon", "vault"] as const;
let meshStore: RedisMeshRootStore | null = null;
let custody: MeshDekCustody | null = null;

/** Service-internal FLE custody accessor — the same port instance injected
 *  into the Dal. Vertical compositions that must open a ciphertext for
 *  SERVER-SIDE consumption (the SigV4 verifier is the one sanctioned case:
 *  HMAC physics demands the plaintext secret) resolve the subject DEK
 *  through here. Never a wire concern: writeMode:"only" columns never
 *  leave PG on generic read paths regardless. */
export function getFieldKeyCustody(): MeshDekCustody {
  if (custody === null) throw new Error("avalon custody accessed before initDal");
  return custody;
}

/** Open one FLE ciphertext for SERVER-SIDE consumption — the vertical escape
 *  composition for writeMode:"only" columns (arch ratified: the value never
 *  leaves PG on generic read paths; the ONLY consumer is internal machine
 *  logic whose physics demands the plaintext — the SigV4 verifier's HMAC).
 *  The plumbing lives here because this is the sanctioned low-level file
 *  (raw-query/getPool allowlist): service code composes semantics, never
 *  driver channels. The plaintext must NEVER leave the calling process. */
export async function openSecuredFieldForService(input: { subject: string; ciphertext: string }): Promise<string> {
  const dek = await getFieldKeyCustody().resolveDek({
    schema: "avalon",
    subject: input.subject,
    execute: async (sql, params) => {
      const r = await getDal().getPool().query(sql, params);
      return { rows: r.rows as unknown[] };
    },
  });
  return openFieldValue(dek, input.ciphertext);
}

export async function initDal(): Promise<void> {
  const { url } = await assertDbEnv();

  meshStore = new RedisMeshRootStore();
  custody = new MeshDekCustody(meshStore);
  getDal({
    connectionString: url,
    schemas: [...OWNED_SCHEMAS],
    max: 10,
    statementTimeoutMs: 30000,
    applicationName: "primebrick-avalon",
    fieldKeyCustody: custody,
  });

  await wireEntityEventEmission(getDal(), "avalon");
}


/** FLE mesh boot sync — fills the mesh root store after the factory boot
 *  wired the Redis cache; secured writes fail closed until a sync succeeds.
 *  Idempotent and monotonic (CRM precedent). */
export async function syncAvalonMesh(): Promise<void> {
  const redis = getRedisClient();
  if (redis === null || meshStore === null) {
    logger.warn("avalon mesh sync skipped — redis cache or mesh store unavailable", { tags: ["avalon", "fle"] });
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
          const r = await getDal().getPool().query(sql, params);
          return { rows: r.rows as unknown[] };
        }),
    });
    logger.info("avalon mesh sync resolved", { tags: ["avalon", "fle"], ...outcome });
  } catch (err) {
    logger.warn("avalon mesh sync failed — custody stays fail-closed until a sync succeeds", { tags: ["avalon", "fle"], error: err });
  }
}

export { getDal } from "@primebrick/dal-pg";

/** Rotation sweep wiring — the piece-10 fork-C composition (boot self-heal
 *  + event-driven liveness) shared identically across every FLE owner
 *  service. Called once from onReady after the mesh boot sync; internal
 *  triggers are fire-and-forget convergence, never boot-blocking (mixed-
 *  generation reads are a legal steady state — piece 10.7). */
export async function wireAvalonRotationSweep(): Promise<void> {
  if (meshStore === null) return;
  await wireRotationSweep({
    schema: "avalon",
    meshStore,
    execute: async (sql, params) => {
      // standards-exempt: getPool — rotation sweep executor port: infra custody seam mirroring the anchorExistsPg sanctioned pattern
      const r = await getDal().getPool().query(sql, params as never[]);
      return { rows: r.rows as Record<string, unknown>[] };
    },
    syncMesh: syncAvalonMesh,
  });
}
