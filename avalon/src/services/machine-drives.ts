/**
 * MachineDrivesService — the brick-owned drive backend
 * (arch-compliance-center-document-generation T2, DOTTRINA DRIVE ratificata
 * utente 2026-12-23: "UN SOLO DISCO PER BRICK — protected-<service>").
 *
 * One disk per brick, exactly like one disk per user/org/public: the module
 * namespace is JIT-provisioned at first write — the brick never performs
 * provisioning ceremonies. Ownership lives in the real `owning_module`
 * column (queryable, enforceable), never metadata. Users can never touch
 * these namespaces: not through the personal files surface (which refuses
 * system actors by construction) and not through the bytepath user routes
 * (the grant algebra has no user-shaped path into a module-owned namespace
 * — denial is existence-hiding, bytepath.ts doctrine).
 *
 * The caller-service identity is NEVER an input: it is derived from the
 * verified proof-of-possession signer (`x-pb-service` — the signature only
 * verifies under the claimed service's key, so the claim is possession-
 * proven). A brick physically cannot name another brick's drive: the
 * write surface accepts no namespace parameter at all.
 */
import { runWithSession } from "@primebrick/sdk";
import { DomainService, Filter, Project, field } from "@primebrick/dal-pg";
import { actorSession, entityActor } from "../db/entity-repo.js";
import { NamespaceEntity } from "../domain/entities/namespace_entity.js";
import { ObjectEntity } from "../domain/entities/object_entity.js";

export class MachineDrivesService extends DomainService<NamespaceEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: NamespaceEntity,
      actor: entityActor,
      list: { searchableKeys: ["code"], filterableKeys: new Set(["uuid", "owning_module"]) },
    });
  }

  /** The caller brick's protected namespace — JIT-provisioned on first write.
   *  Mirror of the personal-namespace stamp (files-browser.ts): find by owner
   *  column, create race-safe, concurrent losers converge on the winner. */
  async ensureModuleNamespace(serviceCode: string, actor: string): Promise<{ uuid: string }> {
    const find = () =>
      runWithSession(actorSession(actor), () =>
        this.svcFor(NamespaceEntity as never).find<{ uuid: string }>(
          [Project.field(field(NamespaceEntity, "uuid"))],
          {
            filters: [Filter.fieldValue(field(NamespaceEntity, "owning_module"), "=", serviceCode)],
            throwIfNotFound: false,
          },
        ),
      );

    const existing = await find();
    if (existing) return existing;
    try {
      const created = await runWithSession(actorSession(actor), () =>
        this.svcFor(NamespaceEntity as never).create({
          code: `protected-${serviceCode}`,
          display_name: `Module drive — ${serviceCode}`,
          description: "Brick-owned drive — provisioned at first write, never user-accessible",
          visibility: "private",
          status: "active",
          owning_module: serviceCode,
          lifecycle_policy: {},
        } as never),
      );
      return { uuid: (created as { uuid: string }).uuid };
    } catch (createError) {
      const winner = await find();
      if (winner) return winner;
      throw createError;
    }
  }

  /** The owning module of the drive an object lives in — the machine download
   *  enforcement reads exactly this: which brick's disk the object belongs to.
   *  Null when the object does not exist — the caller maps both absence and
   *  foreign ownership to the same existence-hiding 404. */
  async owningModuleOfObject(objectUuid: string, actor: string): Promise<{ found: boolean; owning_module: string | null }> {
    return runWithSession(actorSession(actor), async () => {
      const obj = await this.svcFor(ObjectEntity as never).find<{ namespace_uuid: string }>(
        [Project.field(field(ObjectEntity, "namespace_uuid"))],
        {
          filters: [Filter.fieldValue(field(ObjectEntity, "uuid"), "=", objectUuid)],
          throwIfNotFound: false,
        },
      );
      if (!obj) return { found: false, owning_module: null };
      const ns = await this.svcFor(NamespaceEntity as never).find<{ owning_module: string | null }>(
        [Project.field(field(NamespaceEntity, "owning_module"))],
        {
          filters: [Filter.fieldValue(field(NamespaceEntity, "uuid"), "=", obj.namespace_uuid)],
          throwIfNotFound: false,
        },
      );
      return { found: true, owning_module: ns?.owning_module ?? null };
    });
  }
}

export const machineDrivesService = new MachineDrivesService();
