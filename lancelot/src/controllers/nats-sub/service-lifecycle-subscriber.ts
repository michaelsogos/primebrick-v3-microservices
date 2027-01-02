/**
 * BE-side NATS subscriber for microservice lifecycle events.
 *
 * Subscribes to service.register, service.heartbeat, service.unregister
 * and persists state changes to the service_registry table via
 * ServiceRegistryService (the domain owner — no Repository here).
 *
 * Status derivation:
 *   http_healthy && nats_connected → 'online'
 *   !http_healthy && !nats_connected → 'offline'
 *   one true, one false → 'going_live'
 */

import { logger, SUPPORTED_LANGUAGES, keyNamespaceOf } from "@primebrick/sdk";
import { DAL_NOW } from "@primebrick/dal-pg";
import { OWNED_SCHEMAS } from "../../db/owned-schemas.js";
import { NatsClient, SERVICE_SUBJECTS, makeNatsRequestRoute, serviceLaneVerify, type ServiceRegisterPayload, type ServiceHeartbeatPayload, type ServiceUnregisterPayload, type ServiceStalePayload } from "@primebrick/sdk";
import { ServiceRegistryService } from "../../modules/system/service-registry.service.js";
import { TranslationsService } from "../../modules/system/translations.service.js";
import { validateNavDeclaration } from "../../modules/module-nav-meta.js";
import { validateEventsDeclaration, validateCallablesDeclaration, validateEntitiesDeclaration, validateFieldsecurityDeclaration, validateDataInventoryDeclaration, effectiveModuleCode } from "@primebrick/sdk";
import { entityRegistry } from "../../modules/mcp/tools/entity-registry.js";
import { discoverEntitiesFromService } from "../../modules/mcp/tools/openapi-discovery.js";
import { serviceEventsBus } from "../../modules/proxy/service-events-bus.js";
import { verifyPresentedProof, type ProofVerdict } from "../../modules/system/certification-verifier.js";
import { pinSubjectFor } from "@primebrick/sdk";

/**
 * Callback type for MCP entity registration when a service comes online.
 * The lifecycle subscriber calls this after a service registers so the MCP
 * module can dynamically register the service's entities.
 */
export type McpEntityRegistrationCallback = (serviceCode: string, baseUrl: string) => Promise<void>;

export class ServiceLifecycleSubscriber {
  private repo: ServiceRegistryService;
  /** Tracks which services have already had their entities registered (avoids re-fetching on every heartbeat). */
  private registeredServices: Set<string> = new Set();

  constructor() {
    this.repo = new ServiceRegistryService();
  }

  async start(): Promise<void> {
    // Registration is a governed correlation-reply handshake (B16): the
    // service publishes with a private reply inbox and retries every 5s
    // until this ack lands — no ack, no heartbeats. Service-lane traffic:
    // the sealed envelope is the proof, no user context exists.
    await makeNatsRequestRoute<ServiceRegisterPayload, { registered: boolean; error?: string }>(
      [
        {
          subject: SERVICE_SUBJECTS.REGISTER,
          queue: "primebrick-api",
          permissions: [],
          verify: serviceLaneVerify,
          handler: async ({ request: payload }) => {
            if (!payload?.code || !payload?.base_url || !payload?.part_of) {
              logger.warn(`service.register rejected for the brick '${payload?.code ?? "unknown"}' — missing required field(s): ${[!payload?.code && "code", !payload?.base_url && "base_url", !payload?.part_of && "part_of"].filter(Boolean).join(", ")}`, {
                tags: ["nats", ...(payload?.code ? [`brick:${payload.code}`] : [])],
                received_base_url: payload?.base_url ?? null,
              });
              return { registered: false, error: "service.register requires non-empty code, base_url and part_of" };
            }
            // Wave-4 certification proof gate (arch-module-certification
            // §11.5) — evaluated FIRST after the shape check: the math is
            // offline and cheap, an impostor must never consume the
            // DB-touching gates below. Present-but-invalid proofs are an
            // active attack surface, never a transition case — typed
            // rejection. Absent/unverifiable pass in observe-mode; the
            // verdict is persisted on the row by handleRegister.
            const proofVerdict = await verifyPresentedProof(payload as unknown as Record<string, unknown>);
            if (proofVerdict.kind === "invalid") {
              logger.warn(`service.register rejected for the brick '${payload.code}' — certification proof invalid: ${proofVerdict.reason}`, {
                tags: ["nats", "security", `brick:${payload.code}`],
              });
              return { registered: false, error: `CERTIFICATION_PROOF_INVALID: ${proofVerdict.reason}` };
            }
            // Static service identity: `code` must derive from `pkg_name`
            // (primebrick-<code>) unless the payload declares an explicit
            // package.json `service_code` override. A drifting code
            // re-identifies the service — different /svc proxy path, i18n
            // namespace and schema claim — rejected at enrollment.
            const codeError = this.checkServiceCodeIntegrity(payload);
            if (codeError) {
              logger.warn(`service.register rejected for the brick '${payload.code}' — ${codeError}`, {
                tags: ["nats", `brick:${payload.code}`],
                received_pkg_name: payload.pkg_name ?? null,
                received_code_source: payload.code_source ?? null,
              });
              return { registered: false, error: codeError };
            }
            const ownershipError = await this.checkSchemaOwnership(payload);
            if (ownershipError) {
              logger.warn(`service.register rejected for the brick '${payload.code}' — ${ownershipError}`, {
                tags: ["nats", `brick:${payload.code}`],
                received_schemas: payload.schemas ?? [],
              });
              return { registered: false, error: ownershipError };
            }
            // A malformed endpoints.nav declaration is rejected at
            // enrollment — it must never reach service_registry and poison
            // /modules or the routes census downstream.
            if (payload.endpoints?.["nav"] !== undefined) {
              const navError = validateNavDeclaration(payload.code, payload.endpoints["nav"], payload.part_of);
              if (navError) {
                logger.warn(`service.register rejected for the brick '${payload.code}' — ${navError}`, {
                  tags: ["nats", `brick:${payload.code}`],
                });
                return { registered: false, error: navError };
              }
            }
            // Redundant `.nav` seeds are rejected at enrollment before the
            // service reaches service_registry. Migrations/manual SQL write
            // translations before registration; this is the first mandatory
            // checkpoint that can prove the authored seed is not merely the
            // composed entity/kind default.
            const navSeedError = await this.checkRedundantNavSeeds(payload);
            if (navSeedError) {
              logger.warn(`service.register rejected for the brick '${payload.code}' — ${navSeedError}`, {
                tags: ["nats", `brick:${payload.code}`],
              });
              return { registered: false, error: navSeedError };
            }
            // Same enrollment gate for endpoints.events — a malformed
            // emits declaration must never reach service_registry.
            const eventsError = validateEventsDeclaration(payload.code, payload.endpoints?.["events"]);
            if (eventsError) {
              logger.warn(`service.register rejected for the brick '${payload.code}' — ${eventsError}`, {
                tags: ["nats", `brick:${payload.code}`],
              });
              return { registered: false, error: eventsError };
            }
            // Same enrollment gate for endpoints.callables — a malformed
            // callables declaration must never reach service_registry.
            const callablesError = validateCallablesDeclaration(payload.code, payload.endpoints?.["callables"]);
            if (callablesError) {
              logger.warn(`service.register rejected for the brick '${payload.code}' — ${callablesError}`, {
                tags: ["nats", `brick:${payload.code}`],
              });
              return { registered: false, error: callablesError };
            }
            // Same enrollment gate for endpoints.entities — the
            // entity→service map served on /modules must never ingest a
            // malformed declaration.
            const entitiesError = validateEntitiesDeclaration(payload.code, payload.endpoints?.["entities"]);
            if (entitiesError) {
              logger.warn(`service.register rejected for the brick '${payload.code}' — ${entitiesError}`, {
                tags: ["nats", `brick:${payload.code}`],
              });
              return { registered: false, error: entitiesError };
            }
            // Same enrollment gate for endpoints.fieldsecurity — the
            // secured-column census feeds the governed RBAC permission
            // inventory, so malformed facts must never reach the registry.
            const fieldsecurityError = validateFieldsecurityDeclaration(payload.code, payload.endpoints?.["fieldsecurity"]);
            if (fieldsecurityError) {
              logger.warn(`service.register rejected for the brick '${payload.code}' — ${fieldsecurityError}`, {
                tags: ["nats", `brick:${payload.code}`],
              });
              return { registered: false, error: fieldsecurityError };
            }
            // Same enrollment gate for endpoints.data_inventory — the
            // integral per-column census federates the privacy scan engine
            // in bedivere, so malformed facts must never reach the registry
            // (a poisoned pg_type or an empty opt-out reason would silently
            // corrupt scan-decisions fleet-wide).
            const dataInventoryError = validateDataInventoryDeclaration(payload.code, payload.endpoints?.["data_inventory"]);
            if (dataInventoryError) {
              logger.warn(`service.register rejected for the brick '${payload.code}' — ${dataInventoryError}`, {
                tags: ["nats", `brick:${payload.code}`],
              });
              return { registered: false, error: dataInventoryError };
            }
            // Translation-cache invalidation at BOOT, not at registration
            // (ordine utente 2026-12-29, raffinato dopo la scoperta del
            // periodicReregister): bricks re-register every 30s forever by
            // ratified design — invalidating on every registration would
            // neutralize the cache (a flush every few seconds fleet-wide).
            // The true boot signal is instance_id turnover: stable across
            // the periodic ticks of one boot, fresh at every reboot. A
            // booting brick applies its db-meta seed patches BEFORE
            // registering, so instance turnover is the one moment the
            // platform provably knows fresh translation rows may exist.
            // In doubt (first-ever registration, legacy brick without
            // instance_id) freshness-first wins: invalidate. Cache failure
            // must never gate a service boot — same doctrine as is_default.
            let bootDetected = true;
            if (payload.instance_id) {
              try {
                const prior = payload.is_behind_scaler
                  ? await this.repo.findByCode(payload.code)
                  : await this.repo.findByCodeAndBaseUrl(payload.code, payload.base_url);
                bootDetected = !prior || prior.instance_id !== payload.instance_id;
              } catch {
                bootDetected = true;
              }
            }
            const result = await this.handleRegister(payload, proofVerdict);
            if (result.registered && bootDetected) {
              try {
                await new TranslationsService().invalidateModuleCache(payload.code);
              } catch (cacheError) {
                logger.warn(`service.register: translation cache invalidation for '${payload.code}' failed — reads stay correct via freshness check (${cacheError instanceof Error ? cacheError.message : String(cacheError)})`, {
                  tags: ["nats", `brick:${payload.code}`],
                });
              }
            }
            return result;
          },
        },
      ],
      { serviceCode: "primebrick-api" },
    );
    await NatsClient.subscribe<ServiceHeartbeatPayload>(
      SERVICE_SUBJECTS.HEARTBEAT,
      async (payload, msg) => {
        return this.handleHeartbeat(payload);
      },
      { queue: "primebrick-api" },
    );
    // Instance-pin shadow for the lifecycle heartbeat — the S1 pin doctrine
    // extended to plain lifecycle subscriptions: the canonical subscription
    // is a queue-group lottery across every lancelot replica, so a
    // measurement can never force deliverability to its own instance through
    // it. The shadow is instance-exclusive by subject construction and runs
    // the IDENTICAL handler — same semantics, deterministic deliverability.
    await NatsClient.subscribe<ServiceHeartbeatPayload>(
      pinSubjectFor(SERVICE_SUBJECTS.HEARTBEAT),
      async (payload, msg) => {
        return this.handleHeartbeat(payload);
      },
    );
    await NatsClient.subscribe<ServiceUnregisterPayload>(
      SERVICE_SUBJECTS.UNREGISTER,
      async (payload, msg) => {
        return this.handleUnregister(payload);
      },
      { queue: "primebrick-api" },
    );
    await NatsClient.subscribe<ServiceStalePayload>(
      SERVICE_SUBJECTS.STALE,
      async (payload, msg) => {
        return this.handleStale(payload);
      },
      { queue: "primebrick-api" },
    );
    logger.done("Subscribed to service.register, service.heartbeat, service.unregister, service.stale", { tags: ["nats"] });

    // No gateway_online beacon (R.50 — user-ratified extinction): bricks
    // re-register on the 30s heartbeat cadence by themselves, so a gateway
    // restart converges within one interval — no announcement needed.

    // Discover entities for services that are already online at startup.
    // This handles the case where the BE restarts while microservices are running.
    void this.discoverExistingServices();
  }

  /**
   * Discover entities for all services already marked as 'online' in the registry.
   * Called once at startup to populate the MCP entity registry for services that
   * registered before the BE was available.
   */
  private async discoverExistingServices(): Promise<void> {
    try {
      // Get all services from the registry
      const allServices = await this.repo.findAll();
      // Module inventory — the BE is never proactive, but it KNOWS every
      // registered service and its current state; make that visible.
      if (allServices.length === 0) {
        logger.info("No microservices discovered in registry", { tags: ["nats"] });
      } else {
        logger.done(`There are ${allServices.length} microservices discovered in registry:`, { tags: ["nats"] });
        for (const svc of allServices) {
          const ref = this.serviceRef(svc, svc.code);
          logger.info(`  ${ref} (${svc.code}) — ${svc.status.toUpperCase()}${svc.is_enabled ? "" : " DISABLED"}`, { tags: ["nats", svc.base_url] });
        }
      }
      for (const service of allServices) {
        if (service.status === "online" && !this.registeredServices.has(service.code)) {
          void this.registerMcpEntities(service.code, service.base_url);
        }
      }
    } catch (err) {
      logger.warn("Failed to discover existing services:", { tags: ["core"], error: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * Canonical service identity for logs: `{pkg_name}/{version}` — the same
   * value used in logs and stamped as User-Agent on outbound calls. Falls back to the service
   * code when the package name isn't known (pre-identity rows).
   */
  private serviceRef(svc: { pkg_name?: string; service_version?: string }, code: string): string {
    return svc.pkg_name
      ? `${svc.pkg_name}${svc.service_version ? `/${svc.service_version}` : ""}`
      : code;
  }

  private deriveStatus(
    http_healthy: boolean,
    nats_connected: boolean,
    checks?: Record<string, { ok: boolean }>,
  ): string {
    // A service whose db migration failed must never serve domain traffic —
    // the dedicated status wins over the generic health derivation.
    if (checks?.db_migration && checks.db_migration.ok === false) return "migration_failed";
    if (http_healthy && nats_connected) return "online";
    if (!http_healthy && !nats_connected) return "offline";
    return "going_live";
  }

  /**
   * Service-code integrity gate for `service.register`.
   *
   * `code` is static identity resolved by the service from its shipped
   * artifact — either derived (`pkg_name` minus the `primebrick-` prefix)
   * or an explicit package.json `service_code` override declared via
   * `code_source='override'`. A payload where `code` does not match the
   * derivation is a service presenting a mutated identity (e.g. a
   * hand-edited `service_code` config row): refused outright — the BE
   * never persists an identity the artifact cannot prove.
   *
   * Rooted instance identity (lane-instancing doctrine): the service code
   * is the ROOT of everything the artifact owns — registry row, `/svc/<code>`
   * proxy routes, i18n namespace, NATS/schema ownership. A code ROOTED at
   * the derivation (`<derived>_<suffix>`, e.g. `avalon_drivex` for a lane
   * instance of avalon) is not a mutated identity — it is the artifact's
   * own namespace extended, conforming to the same naming convention.
   * Codes that merely share letters (`avalonx`, `avalon2`) are NOT rooted —
   * the underscore boundary is the ownership proof — and stay refused.
   */
  private checkServiceCodeIntegrity(payload: ServiceRegisterPayload): string | null {
    const code = payload.code;
    if (!/^[a-z][a-z0-9_]*$/.test(code)) {
      return `service code "${code}" is invalid — must match ^[a-z][a-z0-9_]*$`;
    }
    if (payload.code_source === "override") return null;
    const pkg = payload.pkg_name;
    if (!pkg) return null; // legacy payload without pkg_name — nothing to derive against
    const derived = pkg.replace(/^primebrick-/, "");
    if (code !== derived && !code.startsWith(`${derived}_`)) {
      return (
        `service code "${code}" does not match pkg_name "${pkg}" (expected "${derived}" or a rooted extension "${derived}_<suffix>") — ` +
        `an explicit service_code must be declared in package.json, not runtime config`
      );
    }
    return null;
  }

  /**
   * Redundant `.nav` seed gate for `service.register`.
   *
   * The census routes carry the exact `entity` + `kind` + `label_key`
   * triple. A dict label is composed as the entity plural; a list label as
   * `{app.nav.list_prefix} {entity plural}`. If the authored `.nav` value
   * equals that composition in ANY supported language, the row is illegal
   * redundancy and enrollment must fail before persistence. A different
   * value is legitimate editorial override; missing plural/prefix rows are
   * not equality evidence and stay outside this gate.
   */
  private async checkRedundantNavSeeds(payload: ServiceRegisterPayload): Promise<string | null> {
    const raw = payload.endpoints?.["nav"];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if ((payload.schemas ?? []).length === 0) return null;
    const routes = (raw as Record<string, unknown>)["routes"];
    if (!Array.isArray(routes)) return null;

    // Translation scope is module surface: a lane instance reads its root
    // module's translation schema, never a lane-suffixed one — the same
    // effectiveModuleCode algebra the nav-contract validation applies.
    const ns = effectiveModuleCode(payload.code.toLowerCase(), payload.part_of).toLowerCase();
    const comps: { label_key: string; plural_key: string; kind: "list" | "dict"; entity: string }[] = [];
    for (const rawRoute of routes) {
      if (!rawRoute || typeof rawRoute !== "object" || Array.isArray(rawRoute)) continue;
      const route = rawRoute as Record<string, unknown>;
      const kind = route["kind"];
      const entity = route["entity"];
      const labelKey = route["label_key"];
      if ((kind !== "list" && kind !== "dict") || typeof entity !== "string" || !entity || typeof labelKey !== "string" || !labelKey) continue;
      comps.push({
        label_key: labelKey,
        plural_key: `${ns}.entities.${entity}.plural`,
        kind,
        entity,
      });
    }
    if (comps.length === 0) return null;

    const keysByScope = new Map<string, Set<string>>();
    const need = (scope: string | null, key: string) => {
      if (!scope) return;
      const keys = keysByScope.get(scope) ?? new Set<string>();
      keys.add(key);
      keysByScope.set(scope, keys);
    };
    need("app", "app.nav.list_prefix");
    for (const comp of comps) {
      need(keyNamespaceOf(comp.label_key), comp.label_key);
      need(keyNamespaceOf(comp.plural_key), comp.plural_key);
    }

    const translations = new TranslationsService();
    const values = new Map<string, string>();
    const valueKey = (scope: string, language: string, key: string) => `${scope}\u0000${language}\u0000${key}`;
    for (const [scope, keys] of keysByScope) {
      try {
        const rows = await translations.findTranslationValuesForEnrollment(scope, [...keys], SUPPORTED_LANGUAGES);
        for (const row of rows) values.set(valueKey(scope, row.language, row.key), row.value);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return `NAV_SEED_GATE_UNAVAILABLE: cannot inspect translation scope '${scope}' — enrollment cannot prove .nav seeds legal (${message})`;
      }
    }

    for (const language of SUPPORTED_LANGUAGES) {
      const valueOf = (scope: string | null, key: string): string | undefined =>
        scope === null ? undefined : values.get(valueKey(scope, language, key));
      for (const comp of comps) {
        const authored = valueOf(keyNamespaceOf(comp.label_key), comp.label_key);
        if (authored === undefined) continue;
        const plural = valueOf(keyNamespaceOf(comp.plural_key), comp.plural_key);
        if (plural === undefined) continue;
        const prefix = valueOf("app", "app.nav.list_prefix");
        const composed = comp.kind === "dict"
          ? plural
          : prefix === undefined
            ? undefined
            : `${prefix} ${plural}`;
        if (composed !== undefined && authored === composed) {
          return `REDUNDANT_NAV_SEED: '${comp.label_key}' (${language}) duplicates the composed ${comp.kind} label for entity '${comp.entity}' — delete the .nav seed; construction owns the default`;
        }
      }
    }
    return null;
  }

  /**
   * Schema ownership gate for `service.register`.
   *
   * A service claims the PG schemas of its OWNED_SCHEMAS code contract.
   * The claim is refused (`SCHEMA_OWNERSHIP_CONFLICT`) when:
   *   1. it covers a platform schema — the BE's own OWNED_SCHEMAS list
   *      (public/system/custom) is owned by the platform, never claimable
   *      by a microservice;
   *   2. it overlaps the `schemas` of any registry row whose `code` differs
   *      — claim persists while the row exists (offline/stale included), so
   *      a down service never loses ownership; only the same `code` may
   *      re-claim (restarts, multi-instance).
   *
   * Released only by explicit `service.unregister` (schemas cleared) or
   * admin purge of the row — never by status transitions.
   */
  private async checkSchemaOwnership(payload: ServiceRegisterPayload): Promise<string | null> {
    const claimed = (payload.schemas ?? []).filter((s) => typeof s === "string" && s.length > 0);
    if (claimed.length === 0) {
      logger.warn(`The service ${this.serviceRef(payload, payload.code)} registered with no schema claim — it owns no PG schema`, {
        tags: ["nats", payload.base_url],
      });
      return null;
    }

    const claimedSet = new Set(claimed);

    // Platform schemas are reserved: OWNED_SCHEMAS declares them
    // (public/system/custom); a microservice claiming one is refused.
    const platformHit = OWNED_SCHEMAS.find((s) => claimedSet.has(s));
    if (platformHit) {
      return `SCHEMA_OWNERSHIP_CONFLICT: schema '${platformHit}' is platform-owned and cannot be claimed by service '${payload.code}'`;
    }

    const rows = await this.repo.findAll();
    for (const row of rows) {
      if (row.code === payload.code) continue;
      // Rooted lane family (lane-instancing doctrine, same rule as the
      // service-code gate): a lane instance IS the artifact that owns the
      // schema — `<base>_<lane>` shares the ownership of `<base>` by
      // construction, exactly like a second instance of the same code.
      // The underscore boundary is the ownership proof: `avalon_drivex`
      // is avalon's own family, `avalonx` never is.
      const sameFamily =
        row.code.startsWith(`${payload.code}_`) || payload.code.startsWith(`${row.code}_`);
      if (sameFamily) continue;
      const hit = (row.schemas ?? []).find((s) => claimedSet.has(s));
      if (hit) {
        return `SCHEMA_OWNERSHIP_CONFLICT: schema '${hit}' is already claimed by service '${row.code}' (${row.base_url}, status=${row.status})`;
      }
    }
    return null;
  }

  /**
   * `is_enabled` is a per-CODE operational decision (admin toggle), not a
   * per-row property — a service re-registering at a new base_url or
   * rising from a tombstone must never silently re-enable itself.
   * Decision rule: no prior rows → enabled (new service); any prior row
   * enabled → enabled; every prior row disabled → disabled.
   */
  private async enabledForNewRegistration(code: string): Promise<boolean> {
    const siblings = await this.repo.findAllByCode(code, "INCLUDED");
    if (siblings.length === 0) return true;
    return siblings.some((s) => s.is_enabled);
  }

  private async handleRegister(payload: ServiceRegisterPayload, proofVerdict?: ProofVerdict): Promise<{ registered: boolean; error?: string; key_generation?: number }> {
    const { code, base_url, is_behind_scaler } = payload;
    const status = this.deriveStatus(payload.http_healthy, payload.nats_connected, payload.checks);
    const ref = this.serviceRef(payload, code);
    logger.info(`The service ${ref} is registering`, { tags: ["nats", base_url] });

    // `is_default` is a CLAIM, not a snapshot: `is_default: true` upgrades
    // the row, `false`/absent never downgrades — an admin-set default must
    // survive a service reboot. A claim colliding with a DIFFERENT holder
    // is demoted (keep-winner) and warned, never rejected — a display
    // preference must not gate a service boot.
    let claimDefault: boolean | undefined;
    if (payload.is_default === true) {
      const holder = await this.repo.findDefaultHolder(payload.part_of, code);
      if (holder) {
        claimDefault = false;
        logger.warn(
          `service.register: '${code}' claimed is_default for root '${payload.part_of}' but '${holder.code}' holds it — claim ignored (keep-winner)`,
          { tags: ["nats"] },
        );
      } else {
        claimDefault = true;
      }
    }

    // Shared per-register field set — identical across insert/update and
    // scaler/non-scaler paths (DRY: one payload→row projection). When the
    // claim is absent the column key is omitted so update paths preserve
    // the stored flag.
    const registerFields = {
      ...(claimDefault !== undefined ? { is_default: claimDefault } : {}),
      // Physical replica identity — written on every register so the row
      // always reflects the booting replica; null only for pre-doctrine
      // mixed-version bricks that do not send it yet.
      instance_id: payload.instance_id ?? null,
      service_version: payload.service_version,
      pkg_name: payload.pkg_name,
      capabilities: payload.capabilities ?? [],
      schemas: payload.schemas ?? [],
      // Licensing self-declaration — same refresh-at-every-register
      // precedent as capabilities. Absent payload key persists null: the
      // row always reflects the latest artifact, never a stale summary.
      licensing: payload.licensing ?? null,
      name: payload.name,
      description: payload.description,
      author: payload.author,
      github_repo_url: payload.github_repo_url,
      part_of: payload.part_of,
      endpoints: payload.endpoints,
      icon: payload.icon,
      icon_type: payload.icon_type,
      label_key: payload.label_key,
      status,
      last_health_check_at: DAL_NOW,
      // Wave-4 certification verdict — refreshed at every registration
      // (rendezvous-by-repetition), never by heartbeats: the boot window
      // where enrollment has not landed yet must not flap the flag.
      // certified kind → true + evidence; unverifiable → false + discriminating
      // detail; absent → false + null (honest observe-mode). A missing verdict
      // (legacy caller paths) persists honest absence — never a stale positive.
      certified: proofVerdict?.kind === "certified",
      certification_detail:
        proofVerdict?.kind === "certified"
          ? proofVerdict.detail
          : proofVerdict?.kind === "unverifiable"
            ? { state: "unverifiable", reason: proofVerdict.reason }
            : null,
    };

    if (is_behind_scaler) {
      const existing = await this.repo.findByCode(code);
      if (existing) {
        const oldStatus = existing.status;
        // code is unique for scaler rows — a redeploy at a new base_url
        // moves the row; base_url belongs in the update set.
        await this.repo.updateByCode(code, { ...registerFields, base_url });
        this.logStatusChange(this.serviceRef(payload, code), base_url, oldStatus, status);
        const updated = await this.repo.findByCode(code);
        if (updated) this.emitServiceEvent("service.register", updated);
      } else {
        // Re-registration after a soft-delete: restore the tombstone row —
        // uuid, is_enabled and history survive the remove→re-add cycle.
        const tombstone = await this.repo.findDeletedByCode(code);
        if (tombstone?.uuid) {
          await this.repo.restoreByUuid(tombstone.uuid, tombstone.version);
          await this.repo.updateByCode(code, { ...registerFields, base_url });
          this.logStatusChange(ref, base_url, "restored", status);
          const restored = await this.repo.findByCode(code);
          if (restored) this.emitServiceEvent("service.register", restored);
        } else {
          await this.repo.insert({
            code,
            base_url,
            ...registerFields,
            icon_type: payload.icon_type || "icon",
            is_behind_scaler: true,
            is_enabled: await this.enabledForNewRegistration(code),
          });
          this.logStatusChange(ref, base_url, "unregistered", status);
          const inserted = await this.repo.findByCode(code);
          if (inserted) this.emitServiceEvent("service.register", inserted);
        }
      }
    } else {
      const existing = await this.repo.findByCodeAndBaseUrl(code, base_url);
      if (existing) {
        const oldStatus = existing.status;
        await this.repo.updateByCodeAndBaseUrl(code, base_url, registerFields);
        this.logStatusChange(this.serviceRef(payload, code), base_url, oldStatus, status);
        const updated = await this.repo.findByCodeAndBaseUrl(code, base_url);
        if (updated) this.emitServiceEvent("service.register", updated);
      } else {
        const tombstone = await this.repo.findDeletedByCodeAndBaseUrl(code, base_url);
        if (tombstone?.uuid) {
          await this.repo.restoreByUuid(tombstone.uuid, tombstone.version);
          await this.repo.updateByCodeAndBaseUrl(code, base_url, registerFields);
          this.logStatusChange(ref, base_url, "restored", status);
          const restored = await this.repo.findByCodeAndBaseUrl(code, base_url);
          if (restored) this.emitServiceEvent("service.register", restored);
        } else {
          await this.repo.insert({
            code,
            base_url,
            ...registerFields,
            icon_type: payload.icon_type || "icon",
            is_behind_scaler: false,
            is_enabled: await this.enabledForNewRegistration(code),
          });
          this.logStatusChange(ref, base_url, "unregistered", status);
          const inserted = await this.repo.findByCodeAndBaseUrl(code, base_url);
          if (inserted) this.emitServiceEvent("service.register", inserted);
        }
      }
    }

    // The row is persisted — only now is the service "registered".
    const caps = payload.capabilities ?? [];
    logger.done(
      `The service ${ref} has been registered${caps.length ? ` with the following capabilities: ${caps.join(", ")}` : " with no declared capabilities"}`,
      { tags: ["nats", base_url] },
    );

    // service.register ALWAYS re-discovers: a restarted service may carry
    // new endpoints/capabilities — registration is the moment that
    // sanitizes service continuity. Only heartbeats keep the dedup guard.
    if (status === "online") {
      void this.registerMcpEntities(code, base_url);
    }
    return { registered: true };
  }

  private async handleHeartbeat(payload: ServiceHeartbeatPayload): Promise<void> {
    const { code, base_url, is_behind_scaler } = payload;

    // Wave-4 certification proof gate (arch-module-certification §11.5):
    // a heartbeat carrying a PRESENT-BUT-INVALID proof is an active attack
    // surface and must never count as liveness — the frame is dropped, so a
    // service whose heartbeats are all invalid converges to stale/offline
    // for the platform. Valid/absent/unverifiable pass through: absence is
    // the honest observe-mode steady state of the unsigned fleet, and the
    // certified flag itself is never heartbeat-maintained (the 30s periodic
    // re-registration owns it — no boot-window flap).
    const proofVerdict = await verifyPresentedProof(payload as unknown as Record<string, unknown>);
    if (proofVerdict.kind === "invalid") {
      this.warnInvalidHeartbeat(payload, code, proofVerdict.reason);
      return;
    }

    const status = this.deriveStatus(payload.http_healthy, payload.nats_connected, payload.checks);

    // If the service transitioned to online, discover and register its MCP entities.
    if (status === "online" && !this.registeredServices.has(code)) {
      void this.registerMcpEntities(code, base_url);
    }

    if (is_behind_scaler) {
      const existing = await this.repo.findByCode(code);
      if (existing) {
        const oldStatus = existing.status;
        await this.repo.updateByCode(code, {
          service_version: payload.service_version,
          pkg_name: payload.pkg_name,
          status,
          last_health_check_at: DAL_NOW,
        });
        this.logStatusChange(this.serviceRef(payload, code), base_url, oldStatus, status);
        const updated = await this.repo.findByCode(code);
        if (updated) this.emitServiceEvent("service.heartbeat", updated);
      } else {
        this.warnUnregistered(payload, code);
      }
    } else {
      const existing = await this.repo.findByCodeAndBaseUrl(code, base_url);
      if (existing) {
        const oldStatus = existing.status;
        await this.repo.updateByCodeAndBaseUrl(code, base_url, {
          service_version: payload.service_version,
          pkg_name: payload.pkg_name,
          status,
          last_health_check_at: DAL_NOW,
        });
        this.logStatusChange(this.serviceRef(payload, code), base_url, oldStatus, status);
        const updated = await this.repo.findByCodeAndBaseUrl(code, base_url);
        if (updated) this.emitServiceEvent("service.heartbeat", updated);
      } else {
        this.warnUnregistered(payload, code);
      }
    }
  }

  /** Warn once per service when a heartbeat carries an invalid certification
   *  proof — security-visible without log flooding: the frame cadence is 30s
   *  forever, the attack fact matters once per attacker identity. */
  private warnedInvalidHeartbeat = new Set<string>();
  private warnInvalidHeartbeat(payload: ServiceHeartbeatPayload, code: string, reason: string): void {
    if (this.warnedInvalidHeartbeat.has(code)) return;
    this.warnedInvalidHeartbeat.add(code);
    logger.warn(`The service ${this.serviceRef(payload, code)} sent a heartbeat with an invalid certification proof — dropped, does not count as liveness: ${reason}`, {
      tags: ["nats", "security", payload.base_url],
    });
  }

  /** Warn once per service when a heartbeat arrives with no registry row —
   *  the service must (re-)send service.register; heartbeats don't create rows. */
  private warnedUnregistered = new Set<string>();
  private warnUnregistered(payload: ServiceHeartbeatPayload, code: string): void {
    if (this.warnedUnregistered.has(code)) return;
    this.warnedUnregistered.add(code);
    logger.warn(`The service ${this.serviceRef(payload, code)} sent a heartbeat but is not registered — waiting for service.register`, {
      tags: ["nats", payload.base_url],
    });
  }

  private async handleUnregister(payload: ServiceUnregisterPayload): Promise<void> {
    const { code, base_url, is_behind_scaler } = payload;

    // Unregister MCP entities for this service
    if (this.registeredServices.has(code)) {
      entityRegistry.unregisterModule(code);
      this.registeredServices.delete(code);
      logger.info(`Unregistered entities for service ${code}`, { tags: ["nats"] });
    }

    // Explicit unregister releases the schema claim — only an admin purge
    // or a deliberate shutdown frees ownership; offline/stale rows keep it.
    if (is_behind_scaler) {
      await this.repo.updateByCode(code, {
        status: "offline",
        last_health_check_at: DAL_NOW,
        schemas: [],
      });
    } else {
      await this.repo.updateByCodeAndBaseUrl(code, base_url, {
        status: "offline",
        last_health_check_at: DAL_NOW,
        schemas: [],
      });
    }
    logger.warn(`The service ${this.serviceRef(payload, code)} is down (unregistered)`, { tags: ["nats", base_url] });
    this.emitServiceEvent("service.unregister", {
      code,
      base_url,
      is_behind_scaler,
    });
  }

  /**
   * Handle service.stale events published by the stale-detection job.
   * Fetches the updated service from the DB and emits it on the SSE bus.
   */
  private async handleStale(payload: ServiceStalePayload): Promise<void> {
    const { code, is_behind_scaler, base_url } = payload;
    const updated = is_behind_scaler
      ? await this.repo.findByCode(code)
      : await this.repo.findByCodeAndBaseUrl(code, base_url);
    if (updated) {
      this.emitServiceEvent("service.stale", updated);
    }
  }

  /**
   * Emit a service event on the SSE event bus.
   * The event id is deterministic per service code + timestamp to allow
   * FE-side deduplication.
   */
  private emitServiceEvent(eventType: string, data: unknown): void {
    const code = (data as { code?: string })?.code ?? "unknown";
    serviceEventsBus.emit({
      id: `${eventType}:${code}:${Date.now()}`,
      event: eventType,
      data,
    });
  }

  /**
   * Log only real persisted status transitions:
   *   → online      success (service became reachable)
   *   → going_live  warn    (degraded — one leg down, or heartbeat lost)
   *   → offline     warn    (unreachable)
   * Heartbeats that don't change the status produce no log.
   */
  private logStatusChange(ref: string, baseUrl: string, oldStatus: string, newStatus: string): void {
    if (oldStatus === newStatus) return;
    if (newStatus === "online") {
      logger.done(`The service ${ref} is live!`, { tags: ["nats", baseUrl] });
    } else {
      logger.warn(`The service ${ref} is ${newStatus}`, { tags: ["nats", baseUrl] });
    }
  }

  /**
   * Discover entities from a microservice's OpenAPI spec and register them
   * in the MCP entity registry. This enables dynamic MCP tool dispatch for
   * microservice entities without manual configuration.
   */
  private async registerMcpEntities(code: string, baseUrl: string): Promise<void> {
    try {
      // Owning package identity for the MCP startup log ({pkg}/{version}).
      const svc = (await this.repo.findAllByCode(code))[0];
      const sourceRef = svc ? this.serviceRef(svc, code) : code;

      const entities = await discoverEntitiesFromService(baseUrl, sourceRef);
      if (entities.length === 0) {
        // Spec fetched (or absent) but no /api/v1/entities/* CRUD routes —
        // mark as registered to avoid retrying on every heartbeat.
        this.registeredServices.add(code);
        logger.info(`No entity CRUD routes found for ${sourceRef}`, { tags: ["nats"] });
        return;
      }

      // Clear any existing entries for this module first (in case of re-registration)
      entityRegistry.unregisterModule(code);

      for (const entity of entities) {
        entityRegistry.registerProxyEntity(code, {
          entity: entity.entity,
          label: entity.label,
          supported_operations: entity.supported_operations,
        }, sourceRef);
      }

      this.registeredServices.add(code);
      logger.done(`Fetched ${entities.length} paths for Entity CRUD operations for ${sourceRef}: ${entities.map((e) => e.entity).join(", ")}`, { tags: ["nats"] });
    } catch (err) {
      logger.warn(`Failed to register entities for service ${code}`, { tags: ["nats"], error: err instanceof Error ? err.message : String(err) });
    }
  }
}
