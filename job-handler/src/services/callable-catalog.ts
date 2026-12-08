/**
 * callable-catalog — JH-side view of `census.callables`.
 *
 * Fed by `service.register` lifecycle broadcasts (each payload carries the
 * declaring service's `endpoints.callables`, so the catalog self-heals on
 * every registration) with a governed `service.registry.get` census fetch
 * for cold start — the same pattern as webhook's registry-cache, and the
 * sanctioned replacement for reading `public.service_registry` directly
 * (schema sovereignty).
 *
 * Consumed by the job_trigger write path: `target_subject` must resolve to a
 * declared callable — the form's `census.callables` combo is the same list
 * rendered for users, so a write the form could not produce is rejected
 * here too.
 */

import {
  NatsClient,
  callNats,
  SERVICE_SUBJECTS,
  logger,
  type ServiceRegisterPayload,
  type ServiceUnregisterPayload,
} from "@primebrick/sdk";


/** `{service_code, callables}` rows returned by `service.registry.get {census:"callables"}`;
 *  `{service_code, emits}` rows for `{census:"events"}` — the source side. */
interface CensusRow {
  service_code?: string;
  callables?: { subject?: string; payload_schema?: Record<string, unknown>; permissions?: readonly string[] }[];
  emits?: { subject?: string; payload_schema?: Record<string, unknown> }[];
}

const catalog = new Map<string, Map<string, Record<string, unknown> | undefined>>(); // service_code → subject → payload_schema
const laneCatalog = new Map<string, readonly string[]>(); // subject → permissions (the user-required lane signal — non-empty means the default verify chain runs, which system-lane can never satisfy)
const emitCatalog = new Map<string, Map<string, Record<string, unknown> | undefined>>(); // same, for endpoints.events.emits

function indexPayload(p: ServiceRegisterPayload): void {
  const decl = p.endpoints?.["callables"] as
    | { callables?: { subject?: string; payload_schema?: Record<string, unknown>; permissions?: readonly string[] }[] }
    | undefined;
  const subjects = new Map<string, Record<string, unknown> | undefined>();
  for (const c of decl?.callables ?? []) {
    if (typeof c?.subject === "string" && c.subject.length > 0) {
      subjects.set(c.subject, c.payload_schema);
      laneCatalog.set(c.subject, Array.isArray(c.permissions) ? c.permissions : []);
    }
  }
  catalog.set(p.code, subjects);
  const ev = p.endpoints?.["events"] as
    | { emits?: { subject?: string; payload_schema?: Record<string, unknown> }[] }
    | undefined;
  const emits = new Map<string, Record<string, unknown> | undefined>();
  for (const e of ev?.emits ?? []) {
    if (typeof e?.subject === "string" && e.subject.length > 0) {
      emits.set(e.subject, e.payload_schema);
    }
  }
  emitCatalog.set(p.code, emits);
}

/** Census fetch over `service.registry.get` — fills the catalog from the
 * registry rows (the sanctioned source under schema sovereignty). */
async function fetchCensus(): Promise<void> {
  try {
    const rows = await callNats<CensusRow[]>("service.registry.get", { census: "callables" }, { timeoutMs: 3000 });
    for (const row of rows ?? []) {
      if (typeof row?.service_code !== "string") continue;
      const subjects = new Map<string, Record<string, unknown> | undefined>();
      for (const c of row.callables ?? []) {
        if (typeof c?.subject === "string" && c.subject.length > 0) {
          subjects.set(c.subject, c.payload_schema);
          laneCatalog.set(c.subject, Array.isArray(c.permissions) ? c.permissions : []);
        }
      }
      catalog.set(row.service_code, subjects);
    }
    const evRows = await callNats<CensusRow[]>("service.registry.get", { census: "events" }, { timeoutMs: 3000 });
    for (const row of evRows ?? []) {
      if (typeof row?.service_code !== "string") continue;
      const subjects = new Map<string, Record<string, unknown> | undefined>();
      for (const e of row.emits ?? []) {
        if (typeof e?.subject === "string" && e.subject.length > 0) {
          subjects.set(e.subject, e.payload_schema);
        }
      }
      emitCatalog.set(row.service_code, subjects);
    }
  } catch (err) {
    logger.warn(`callable-catalog: census fetch failed — catalog may be incomplete (${String(err)})`, {
      tags: ["jobs"],
    });
  }
}

async function catalogEntries(): Promise<Map<string, Record<string, unknown> | undefined>> {
  if (catalog.size === 0) await fetchCensus();
  const all = new Map<string, Record<string, unknown> | undefined>();
  for (const subjects of catalog.values()) {
    for (const [s, schema] of subjects) if (!all.has(s)) all.set(s, schema);
  }
  return all;
}

/**
 * Union of every callable subject declared by live services. Lazy backstop
 * for callers that race the boot-time `startCallableCatalog` census fetch.
 */
export async function callableSubjects(): Promise<Set<string>> {
  return new Set((await catalogEntries()).keys());
}

/**
 * The callable's emitted `payload_schema` (transport JSON Schema), resolved
 * against the live catalog. `undefined` when the subject is not served or
 * the callable declares no schema — the caller decides whether unmapped
 * checking is possible (a missing schema blocks required-field checks but
 * never silently passes mapped consts).
 */
export async function callablePayloadSchema(
  subject: string,
): Promise<Record<string, unknown> | undefined> {
  return (await catalogEntries()).get(subject);
}

/** The callable's declared RBAC permissions — the user-required lane signal.
 *  Non-empty means the route rides the default verify chain, which throws
 *  AUTH_USER_CONTEXT_MISSING for any dispatch carrying no user identity
 *  (system lane carries none by construction — the engine's own words).
 *  Empty/absent means custom verify — service-lane-friendly or opportunistic.
 *  `undefined` when the subject is absent from the census. */
export async function callablePermissions(subject: string): Promise<readonly string[] | undefined> {
  await catalogEntries();
  return laneCatalog.get(subject);
}

async function emitCatalogEntries(): Promise<Map<string, Record<string, unknown> | undefined>> {
  if (emitCatalog.size === 0) await fetchCensus();
  const all = new Map<string, Record<string, unknown> | undefined>();
  for (const subjects of emitCatalog.values()) {
    for (const [s, schema] of subjects) if (!all.has(s)) all.set(s, schema);
  }
  return all;
}

/**
 * An event emit's declared `payload_schema`, resolved against the live
 * catalog — the SOURCE contract a `payload_map` `kind:"path"` clause reads.
 * `undefined` when the subject is not served or the emit declares no
 * schema (path entries then stay structurally unverifiable, fail-open as
 * before — the emit simply had nothing declared to check against).
 */
export async function emitPayloadSchema(
  subject: string,
): Promise<Record<string, unknown> | undefined> {
  return (await emitCatalogEntries()).get(subject);
}

/**
 * Union of every emit subject declared by live services — wildcard
 * patterns included (the form's `census.emits` combo is the same list).
 */
export async function emitSubjects(): Promise<Set<string>> {
  return new Set((await emitCatalogEntries()).keys());
}

/**
 * NATS subject coverage — `pattern` covers `subject` token-wise: `*` is
 * exactly one token, terminal `>` takes the rest. A wildcard on the
 * SUBJECT side is never covered by a concrete or narrower pattern — a
 * trigger bound wider than anything declared would fire on events no
 * service publishes.
 */
export function subjectCoveredBy(pattern: string, subject: string): boolean {
  const p = pattern.split(".");
  const s = subject.split(".");
  for (let i = 0; i < p.length; i++) {
    if (p[i] === ">") return true;
    const st = s[i];
    if (st === undefined || st === ">" || st === "*") return false;
    if (p[i] !== "*" && p[i] !== st) return false;
  }
  return p.length === s.length;
}

/**
 * The emit declaration covering `subject` — exact match first, then the
 * first declared pattern whose wildcard span covers it. The returned
 * `subject` is the DECLARED pattern (its schema is the source contract
 * `path` entries and passthrough coverage check against).
 */
export async function emitDeclFor(
  subject: string,
): Promise<{ subject: string; schema?: Record<string, unknown> } | undefined> {
  const all = await emitCatalogEntries();
  if (all.has(subject)) return { subject, schema: all.get(subject) };
  for (const [pattern, schema] of all) {
    if (subjectCoveredBy(pattern, subject)) return { subject: pattern, schema };
  }
  return undefined;
}

/** Subscribe to lifecycle events + cold census fetch. Call once at boot,
 * after NATS is up. The census MUST run at boot — a lazy "catalog empty"
 * guard would never backfill services that registered before the
 * subscription (a partially populated catalog looks non-empty). Subscribe
 * first so a register broadcast arriving during the fetch is not lost; a
 * mid-fetch broadcast overwritten by the census self-heals on the next
 * registration. */
export async function startCallableCatalog(): Promise<void> {
  await NatsClient.subscribe<ServiceRegisterPayload>(SERVICE_SUBJECTS.REGISTER, async (p) => {
    indexPayload(p);
    // The registration broadcast IS the fix signal for the suspension
    // restore paths (transient/job_fault/platform_crypto — ratified
    // matrix): a service that re-registers is back, so its suspended
    // triggers re-arm. Lazy import breaks the static cycle (catalog →
    // restore → jobs.service → catalog — the hook validates against the
    // catalog). Fire-and-forget — the catalog must never block on the scan.
    void import("./suspension-restore.js")
      .then((m) => m.restoreOnServiceRegistration(p.code))
      .catch((err) => {
        logger.warn(`suspension-restore scan failed for ${p.code}: ${String(err)}`, { tags: ["jobs"] });
      });
  });
  await NatsClient.subscribe<ServiceUnregisterPayload>(SERVICE_SUBJECTS.UNREGISTER, async (p) => {
    catalog.delete(p.code);
    emitCatalog.delete(p.code);
  });
  await fetchCensus();
  logger.done("callable-catalog: subscribed to service lifecycle events", { tags: ["jobs"] });
}
