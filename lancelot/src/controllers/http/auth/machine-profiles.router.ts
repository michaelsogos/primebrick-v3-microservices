/**
 * machine-profiles.router — the machine identity plane surface (R3).
 *
 * Standard entity router via `makeEntityRouter` for the registry window —
 * meta/list/get/update(+audit) — PLUS the two orchestrated actions that are
 * the ONLY birth/credential paths of a machine (design ratified 2026-12-29:
 * provisioning is an orchestrated act, never a CRUD insert — `create` is
 * deliberately absent from the permission table, so the route never exists):
 *
 *   GET  /api/v1/entities/machine_profile/meta        → entity metadata
 *   GET  /api/v1/entities/machine_profile/list        → the machine fleet
 *   GET  /api/v1/entities/machine_profile/:uuid       → single machine
 *   PUT  /api/v1/entities/machine_profile/:uuid       → the operator acts
 *       (revocation is_active=false, description, expiry — immutable keys
 *       like hydra_client_id are rejected by the meta-derived update schema)
 *   GET  /api/v1/entities/machine_profile/:uuid/audit → audit history
 *
 *   POST /api/v1/actions/machine_provision            → orchestrated birth:
 *       hydra client (audience-restricted, metadata-bound) + registry row +
 *       the client_secret shown exactly once
 *   POST /api/v1/actions/machine_mint_static_key      → the weak webhook
 *       credential mint: pbk_ key shown once, hash-only at rest
 *   POST /api/v1/actions/machine_rotate_secret        → compromise containment:
 *       the strong credential re-emitted on the SAME hydra client (substitution,
 *       never rebirth) — the new secret shown once, the old one dead at once
 */

import { z } from "zod";
import { Permission } from "@primebrick/sdk";

import { makeEntityRouter } from "../../../http/entity-router.js";
import { makeProtectedRouter } from "../../../http/protected-router.js";
import { registerRoutes } from "../../../http/define-route.js";
import { asyncHandler } from "../../../http/async-handler.js";
import { validateBody } from "../../../http/validation.js";
import { rbacHandler } from "../../../modules/auth/rbac.middleware.js";
import { ListQueryBaseSchema } from "../../../http/list-query.js";
import { machineProfileMeta } from "../../../modules/auth/machine-profiles.meta.js";
import { MachineProfileEntity } from "../../../modules/auth/machine_profile_entity.js";
import { getMachineProfileService } from "../../../modules/auth/services/machine-profile.service.js";

const MachineProvisionBodySchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(2000).optional(),
  permissions: z.array(z.string().min(1).max(255)).max(200),
  expires_at: z.string().datetime().optional(),
});

const MachineMintStaticKeyBodySchema = z.object({
  uuid: z.string().uuid(),
});

export function machineProfilesRouter() {
  const service = getMachineProfileService();

  const entityRouter = makeEntityRouter({
    entityName: "machine_profile",
    entity: MachineProfileEntity,
    meta: machineProfileMeta,
    service,
    permissions: {
      meta: [Permission.MACHINE_PROFILE_READ_ALL, Permission.MACHINE_PROFILE_READ_SINGLE],
      list: [Permission.MACHINE_PROFILE_READ_ALL],
      get: [Permission.MACHINE_PROFILE_READ_SINGLE],
      update: [Permission.MACHINE_PROFILE_UPDATE_SINGLE],
      audit: [Permission.MACHINE_PROFILE_READ_AUDIT],
      // create / delete / restore / purge deliberately ABSENT — birth is the
      // orchestrated action below, death is revocation or a governed hard op.
    },
    schemas: {
      listQuery: ListQueryBaseSchema,
    },
  });

  const actionsRouter = makeProtectedRouter();
  registerRoutes(actionsRouter, [
    {
      method: "post",
      path: "/api/v1/actions/machine_provision",
      permission: rbacHandler([Permission.MACHINE_PROFILE_CREATE_SINGLE]),
      middlewares: [validateBody(MachineProvisionBodySchema)],
      handler: asyncHandler(async (req, res) => {
        const input = req.body as z.infer<typeof MachineProvisionBodySchema>;
        const provisioned = await service.provision({
          name: input.name,
          description: input.description,
          permissions: input.permissions,
          expires_at: input.expires_at ? new Date(input.expires_at) : null,
        });
        res.json({
          success: true,
          machine: {
            uuid: provisioned.uuid,
            client_id: provisioned.client_id,
            // shown ONCE here — never stored retrievable, never repeated
            client_secret: provisioned.client_secret,
          },
        });
      }),
    },
    {
      method: "post",
      path: "/api/v1/actions/machine_mint_static_key",
      permission: rbacHandler([Permission.MACHINE_PROFILE_UPDATE_SINGLE]),
      middlewares: [validateBody(MachineMintStaticKeyBodySchema)],
      handler: asyncHandler(async (req, res) => {
        const input = req.body as z.infer<typeof MachineMintStaticKeyBodySchema>;
        const minted = await service.mintStaticKey(input.uuid);
        res.json({ success: true, static_key: minted.static_key });
      }),
    },
    {
      method: "post",
      path: "/api/v1/actions/machine_rotate_secret",
      permission: rbacHandler([Permission.MACHINE_PROFILE_UPDATE_SINGLE]),
      middlewares: [validateBody(MachineMintStaticKeyBodySchema)],
      handler: asyncHandler(async (req, res) => {
        const input = req.body as z.infer<typeof MachineMintStaticKeyBodySchema>;
        const rotated = await service.rotateSecret(input.uuid);
        res.json({
          success: true,
          // shown ONCE here — custody is hydra's, never ours: the response
          // is the one and only disclosure of the new strong secret.
          client_secret: rotated.client_secret,
        });
      }),
    },
  ]);

  // one router, two surfaces: the actions register first so the literal
  // paths never collide with the entity `:uuid` params (different prefixes
  // anyway — entities vs actions — but the order documents the intent).
  const router = makeProtectedRouter();
  router.use(actionsRouter);
  router.use(entityRouter);
  return router;
}
