/**
 * `DomainService<TEntity>` — the base class every BE worker service that
 * owns one entity extends:
 *
 *   class UserService extends DomainService<UserProfileEntity> { … }
 *
 * It binds the dal-pg `DomainService` base (imported here under the private
 * `DalDomainService` alias — consumers only ever see THIS `DomainService`)
 * to the BE-specific dependencies the library cannot own (mirrors
 * `http/entity-service.ts` — the SAME wiring, expressed as inheritance):
 *
 * It injects the BE-specific dependencies the library cannot own (mirrors
 * `http/entity-service.ts` — the SAME wiring, expressed as inheritance):
 *
 *   - `dal`        — the BE gateway singleton (via `DomainService`'s ctor);
 *                    its internal repo is already `withCache`-decorated
 *   - `auditPort`  — `EntityAuditPort`: `{table}_audit` writer PLUS the
 *                    entity-changed markers (Redis presence + NATS publish)
 *   - `actor`      — ALS `requireActor`
 *   - `debugCode`  — `PB_<CODE>_FORCE_EMPTY`/`FORCE_ERROR` dev toggles on
 *                    `list` (BE-only: the library bans env reads)
 *
 * Custom queries live as methods on the subclass using the governed
 * facade — `this.svc.find`/`this.svc.query` reads, `this.svc.*` writes,
 * `this.svcFor(entity)` cross-entity. `this.dal` is private to the
 * library base; `getDal()` is the infra seam (never a consumer door).
 */

import {
  DomainService as DalDomainService,
  type EntityServiceConfig as DalEntityServiceConfig,
  type EntityListQuery,
  type EntityListResult,
} from "@primebrick/dal-pg";
import { requireActor, runWithSession, type Session } from "@primebrick/sdk";

import { EntityAuditPort } from "./entity-audit-port.js";
import { dalInfra } from "./dal-gateway.js";
import { NotFoundError } from "../http/api-errors.js";

/**
 * Worker-service config — the dal-pg `EntityServiceConfig` minus the
 * dependencies this base injects (`repo`, `auditPort`, `actor`),
 * plus the BE-only `debugCode` dev toggle.
 */
export type DomainServiceConfig<TEntity> = Omit<
  DalEntityServiceConfig<TEntity>,
  "repo" | "auditPort" | "actor"
> & {
  /**
   * Entity code for list debug toggles: `PB_<CODE>_FORCE_EMPTY=1` /
   * `PB_<CODE>_FORCE_ERROR=1` short-circuit the list (dev-only).
   */
  debugCode?: string;
};

export abstract class DomainService<
  TEntity extends Record<string, unknown>,
> extends DalDomainService<TEntity> {
  private readonly debugCode?: string;
  private _auditPort?: EntityAuditPort;

  protected constructor(cfg: DomainServiceConfig<TEntity>) {
    const { debugCode, ...rest } = cfg;
    // `actor` rides the RAW ctor cfg so `svcFor` (the library's cross-entity
    // door) inherits it — the library reads `this.cfg.actor` there, while
    // the main `svc` gets it from `buildConfig()`. The resolver degrades to
    // "system" when session-less: legitimate background paths (retention
    // sweeps, enrollment) carry no ALS session, and their honest actor IS
    // "system" — identical to the library's own fallback, never a silent
    // loss when a session exists. `buildConfig()` still injects strict
    // `requireActor` for the service's own entity.
    super({
      ...rest,
      actor: () => {
        try {
          return requireActor();
        } catch {
          return "system";
        }
      },
    });
    this.debugCode = debugCode;
  }

  /**
   * Audit port bound to the non-tx gateway repo (`getDal()` — the same
   * singleton the base resolves; the infra seam, not a consumer door) —
   * for tx-unscoped write paths (`{ actor, audit: this.auditPort }`).
   * Tx-scoped writes MUST bind a fresh `new EntityAuditPort(tx)` instead so
   * audit rows land inside the same transaction.
   */
  protected get auditPort(): EntityAuditPort {
    return (this._auditPort ??= new EntityAuditPort(dalInfra()));
  }

  /**
   * BE binding — injects auditPort/actor into the composed service.
   * Runs lazily inside `svc` resolution, so `this.dal` is valid
   * here (post-bootstrap) and the constructor stays I/O-free.
   * (`userEntity` is gone — the library hardwires `public.user_profiles`
   * joins on every auditable read.)
   */
  /**
   * Run `fn` under a synthetic session carrying the declared actor — the
   * governed door for writes whose attribution is not the ambient user
   * (self-attribution on JIT provisioning, `system:*` background work).
   * `svc` resolves `requireActor` from it exactly as a request resolves
   * the real session.
   */
  protected runAs<T>(actor: string, fn: () => T): T {
    const session: Session = {
      actor,
      roles: [],
      idpCode: null,
      idpOrg: null,
      idpUsername: null,
    };
    return runWithSession(session, fn);
  }

  protected override buildConfig(): DalEntityServiceConfig<TEntity> {
    return {
      ...this.cfg,
      // FACTORY form — resolved per write on the ACTIVE repo, so a
      // `svc.op(…, tx)` lands audit rows + markers inside the caller's tx.
      auditPort: (repo) => new EntityAuditPort(repo),
      actor: requireActor,
    };
  }

  override list(q: EntityListQuery): Promise<EntityListResult<TEntity>> {
    const code = this.debugCode;
    if (code) {
      if (process.env[`PB_${code}_FORCE_EMPTY`] === "1") {
        const p = Math.max(1, Number(q.page) || 1);
        const ps = Math.min(100, Math.max(1, Number(q.page_size) || 25));
        return Promise.resolve({ rows: [], page: p, page_size: ps, total: 0n });
      }
      if (process.env[`PB_${code}_FORCE_ERROR`] === "1") {
        throw new NotFoundError(`[${code}] forced list error`, {
          internal_code: "FORCED_ERROR",
        });
      }
    }
    return super.list(q);
  }
}
