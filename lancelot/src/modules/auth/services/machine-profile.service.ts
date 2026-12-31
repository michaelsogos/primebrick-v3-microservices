/**
 * machine-profile.service — THE machine identity plane service (R3,
 * design ratified 2026-12-29 in ai-plans/iam-ory-replaces-casdoor.md).
 *
 * Owns everything about `public.machine_profiles`:
 *
 * - COMPOSITION LOOKUP (`findByHydraClientId`) — the discrimination answer
 *   of the auth middleware. Deliberately UNcached: the revocation law
 *   (spec leg 4) is "is_active=false bites on the very next request" —
 *   one indexed read per machine request is the honest cost, beside the
 *   live introspection the edge already pays per request.
 * - ORCHESTRATED PROVISIONING (`provision`) — never a CRUD insert: one act
 *   creates the hydra client (client_credentials, audience-restricted,
 *   metadata-bound) AND the registry row, returning the secret exactly
 *   once. Compensation: a row failure after client creation deletes the
 *   client — never an orphaned strong credential.
 * - STATIC KEY MINT (`mintStaticKey`) — the weak webhook credential: pbk_
 *   key shown once, SHA-256 hash + display prefix stored.
 *
 * The entity CRUD surface (list/get/update) rides the inherited governed
 * `svc` — create/delete are NOT exposed: birth is provisioning, death is
 * revocation (`is_active=false`) or a hard delete by hand.
 */

import { logger, generateApiKey, hashApiKey, extJsonStringify} from "@primebrick/sdk";
import { field, Filter, Project, newUuidV7, type UUID } from "@primebrick/dal-pg";

import { DomainService } from "../../../db/domain-service.js";
import { MachineProfileEntity } from "../machine_profile_entity.js";
import { getOryConfig } from "./ory/ory-config.js";
import { NotFoundError, ApiError } from "../../../http/api-errors.js";
import { extJsonStringify } from "@primebrick/sdk";

/**
 * The canonical PrimeBrick API resource-id — the audience every provisioned
 * machine client is restricted to at issuance, and the only non-empty
 * audience the composition accepts (R-IAM-7 enforcement). Fixed in writing
 * here: the plan's open point closes with this constant — URL-shaped like
 * the existing probe/facade audiences (`https://mcp.primebrick.local`).
 */
export const PRIMEBRICK_API_AUDIENCE = "https://api.primebrick.local";

export type MachineRow = {
  uuid: UUID;
  name: string;
  description: string | null;
  hydra_client_id: string | null;
  permissions: string[] | null;
  is_system: boolean | null;
  is_active: boolean | null;
  expires_at: Date | null;
};

const MACHINE_ROW_PROJECTION = [
  Project.field(field(MachineProfileEntity, "uuid")),
  Project.field(field(MachineProfileEntity, "name")),
  Project.field(field(MachineProfileEntity, "description")),
  Project.field(field(MachineProfileEntity, "hydra_client_id")),
  Project.field(field(MachineProfileEntity, "permissions")),
  Project.field(field(MachineProfileEntity, "is_system")),
  Project.field(field(MachineProfileEntity, "is_active")),
  Project.field(field(MachineProfileEntity, "expires_at")),
];

export class MachineProfileService extends DomainService<MachineProfileEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: MachineProfileEntity as never,
      list: {
        searchableKeys: ["name", "description"],
        filterableKeys: new Set(["name", "is_active", "is_system", "hydra_client_id"]),
      },
    });
  }

  /**
   * The composition lookup — UNcached by law (spec leg 4: revocation bites
   * on the very next request). Returns the row or null; the caller decides
   * the fail-closed verdict.
   */
  async findByHydraClientId(clientId: string): Promise<MachineRow | null> {
    const row = await this.svc.find<MachineRow>(MACHINE_ROW_PROJECTION, {
      filters: [Filter.fieldValue(field(MachineProfileEntity, "hydra_client_id"), "=", clientId)],
      throwIfNotFound: false,
    });
    return row ?? null;
  }

  /** Registry read by uuid — /auth/me machine branch + entity get. */
  async getMachineByUuid(uuid: string): Promise<MachineRow | null> {
    const row = await this.svc.find<MachineRow>(MACHINE_ROW_PROJECTION, {
      filters: [Filter.fieldValue(field(MachineProfileEntity, "uuid"), "=", uuid)],
      throwIfNotFound: false,
    });
    return row ?? null;
  }

  /**
   * ORCHESTRATED PROVISIONING — one act, three truths: hydra client +
   * registry row + the secret shown once. Compensation ordering: the row
   * insert failure deletes the just-created client (never an orphan strong
   * credential floating in hydra with no registry truth).
   */
  async provision(input: {
    name: string;
    description?: string;
    permissions: string[];
    expires_at?: Date | null;
  }): Promise<{ uuid: UUID; client_id: string; client_secret: string }> {
    const oryCfg = await getOryConfig();
    if (!oryCfg) {
      throw new ApiError(
        "about:blank",
        "Ory engine not configured",
        503,
        "Machine provisioning requires the ory engine — the deployment runs another auth engine.",
        { internal_code: "MACHINE_PROVISION_NO_ORY" },
      );
    }

    const uuid = newUuidV7() as UUID;
    const clientId = `machine-${uuid}`;
    const clientSecret = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");

    // 1. the hydra client — strong credential custody, audience-restricted,
    //    metadata-bound back to the registry row
    const createRes = await fetch(`${oryCfg.hydra_admin_url}/clients`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({
        client_id: clientId,
        client_secret: clientSecret,
        grant_types: ["client_credentials"],
        token_endpoint_auth_method: "client_secret_post",
        audience: [PRIMEBRICK_API_AUDIENCE],
        metadata: { primebrick_machine_uuid: uuid },
      }),
    });
    if (createRes.status !== 201) {
      const detail = await createRes.text().catch(() => "");
      throw new ApiError(
        "about:blank",
        "Hydra client creation failed",
        502,
        `The identity provider refused the machine client creation (${createRes.status}): ${detail.slice(0, 200)}`,
        { internal_code: "MACHINE_PROVISION_HYDRA_FAILED" },
      );
    }

    // 2. the registry row — compensation deletes the client on failure
    try {
      await this.svc.create({
        uuid,
        name: input.name,
        description: input.description ?? null,
        hydra_client_id: clientId,
        permissions: input.permissions,
        is_system: false,
        is_active: true,
        expires_at: input.expires_at ?? null,
      } as Record<string, unknown>);
    } catch (err) {
      await fetch(`${oryCfg.hydra_admin_url}/clients/${encodeURIComponent(clientId)}`, {
        method: "DELETE",
      }).catch((e) => logger.warn(`machine provision compensation failed for ${clientId}: ${e}`, { tags: ["auth"] }));
      throw err;
    }

    return { uuid, client_id: clientId, client_secret: clientSecret };
  }

  /**
   * STATIC KEY MINT — the weak webhook credential: generated once, shown
   * once, stored hash-only. 1:1 per machine — re-minting REPLACES the
   * previous key (the old hash dies in the same write, rotation by
   * substitution — overlap windows are a future procedure if ever needed).
   */
  async mintStaticKey(uuid: string): Promise<{ static_key: string }> {
    const machine = await this.getMachineByUuid(uuid);
    if (!machine) {
      throw new NotFoundError("Machine not found", { internal_code: "MACHINE_NOT_FOUND" });
    }
    const { key, prefix } = generateApiKey();
    const hash = await hashApiKey(key);
    const current = await this.svc.find<{ version: bigint }>(
      [Project.field(field(MachineProfileEntity, "version" as never))],
      { filters: [Filter.fieldValue(field(MachineProfileEntity, "uuid"), "=", uuid)] },
    );
    if (!current) {
      throw new NotFoundError("Machine not found", { internal_code: "MACHINE_NOT_FOUND" });
    }
    await this.svc.update(uuid, {
      static_key_hash: hash,
      static_key_prefix: prefix,
      version: current.version,
    } as Record<string, unknown> & { version: bigint });
    return { static_key: key };
  }

  /**
   * SECRET ROTATION — the compromise-containment act (R3.4, design
   * `iam-ory-replaces-casdoor.md` §6: rotation is re-emission on the SAME
   * hydra client — substitution, never rebirth): a fresh secret replaces
   * the old one at the issuer, shown ONCE here, never stored anywhere on
   * our side (the row carries no secret material by construction — nothing
   * to update). The machine's identity is untouched: same uuid, same
   * hydra_client_id, the actor string and the audit trail stay continuous.
   * Measured mechanics (probe 2026-12-30): hydra PATCH replace
   * /client_secret — the old secret dies at the issuer immediately.
   * Refused for machines that do not exist or are not active: a secret is
   * never emitted into the void.
   */
  async rotateSecret(uuid: string): Promise<{ client_secret: string }> {
    const machine = await this.getMachineByUuid(uuid);
    if (!machine) {
      throw new NotFoundError("Machine not found", { internal_code: "MACHINE_NOT_FOUND" });
    }
    if (!machine.is_active) {
      throw new ApiError(
        "about:blank",
        "Machine is not active",
        409,
        "The machine is revoked — reactivate it before rotating its credential. No secret was emitted.",
        { internal_code: "MACHINE_ROTATE_INACTIVE" },
      );
    }
    if (!machine.hydra_client_id) {
      throw new ApiError(
        "about:blank",
        "Machine has no strong credential",
        409,
        "The machine carries no hydra client binding — there is no strong secret to rotate.",
        { internal_code: "MACHINE_ROTATE_NO_CLIENT" },
      );
    }
    const oryCfg = await getOryConfig();
    if (!oryCfg) {
      throw new ApiError(
        "about:blank",
        "Ory engine not configured",
        503,
        "Secret rotation requires the ory engine — the deployment runs another auth engine.",
        { internal_code: "MACHINE_ROTATE_NO_ORY" },
      );
    }

    const newSecret = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");

    const patchRes = await fetch(`${oryCfg.hydra_admin_url}/clients/${encodeURIComponent(machine.hydra_client_id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify([{ op: "replace", path: "/client_secret", value: newSecret }]),
    });
    if (!patchRes.ok) {
      const detail = await patchRes.text().catch(() => "");
      throw new ApiError(
        "about:blank",
        "Hydra client secret rotation failed",
        502,
        `The identity provider refused the secret rotation (${patchRes.status}): ${detail.slice(0, 200)}`,
        { internal_code: "MACHINE_ROTATE_HYDRA_FAILED" },
      );
    }
    // shown ONCE here — custody is hydra's, never ours: nothing to persist.
    return { client_secret: newSecret };
  }
}

let instance: MachineProfileService | null = null;
export function getMachineProfileService(): MachineProfileService {
  if (!instance) instance = new MachineProfileService();
  return instance;
}
