/**
 * teams.router — thin controller for the `team` entity.
 *
 * Standard entity CRUD via `makeEntityRouter` — the mandatory chain
 * (permission, uuid/body/query validation, runEntityWrite tx) is
 * non-overridable. Teams are pure-platform entities (no IdP sync — the
 * membership resolution rides the AuthUser header doctrine), so the generic
 * service is the whole implementation.
 *
 *   GET    /api/v1/entities/team/meta       → entity metadata
 *   GET    /api/v1/entities/team/list       → paginated list
 *   GET    /api/v1/entities/team/:uuid      → single record
 *   POST   /api/v1/entities/team            → create
 *   PUT    /api/v1/entities/team/:uuid      → update
 *   DELETE /api/v1/entities/team/:uuid      → soft-delete
 *   POST   /api/v1/entities/team/:uuid/restore → restore
 *   GET    /api/v1/entities/team/:uuid/audit   → audit history
 */
import { z } from "zod";
import { Permission } from "@primebrick/sdk";
import { makeEntityRouter } from "../../../http/entity-router.js";
import { entityWriteBody } from "../../../http/entity-write.js";
import { teamMeta } from "../../../modules/auth/teams.meta.js";
import { TeamEntity } from "../../../modules/auth/team_entity.js";
import { getTeamsService } from "../../../modules/auth/services/teams.service.js";

// org_uuid is optional on the wire BY CONSTRUCTION: the service derives the
// caller's org tenancy server-side (a client-supplied foreign org would be a
// cross-tenant write vector — the service rejects any mismatch).
const CreateBodySchema = entityWriteBody(z.object({
  org_uuid: z.string().uuid().optional(),
  code: z.string().min(1, { message: "app.common.validation.required" }).max(255, { message: 'app.common.validation.too_long|{"max": 255}' }),
  name: z.string().min(1, { message: "app.common.validation.required" }).max(255, { message: 'app.common.validation.too_long|{"max": 255}' }),
  description: z.string().max(2048).optional().or(z.literal("")),
}));

const UpdateBodySchema = entityWriteBody(z.object({
  code: z.string().min(1).max(255).optional(),
  name: z.string().min(1).max(255).optional(),
  description: z.string().max(2048).optional().or(z.literal("")),
  version: z.union([z.number().int().min(0), z.bigint()]).optional(),
}));

export function teamsRouter() {
  return makeEntityRouter({
    entityName: "team",
    entity: TeamEntity,
    meta: teamMeta,
    service: getTeamsService(),
    permissions: {
      meta: [Permission.TEAM_READ_ALL, Permission.TEAM_READ_SINGLE],
      list: [Permission.TEAM_READ_ALL],
      get: [Permission.TEAM_READ_SINGLE],
      create: [Permission.TEAM_CREATE_SINGLE],
      update: [Permission.TEAM_UPDATE_SINGLE],
      delete: [Permission.TEAM_DELETE_SINGLE],
      restore: [Permission.TEAM_RESTORE_SINGLE],
      audit: [Permission.TEAM_READ_AUDIT],
    },
    schemas: {
      createBody: CreateBodySchema,
      updateBody: UpdateBodySchema,
    },
  });
}
