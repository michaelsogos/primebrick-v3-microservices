/**
 * team-members.router — thin controller for the `team_member` entity.
 * Same standard shape as teams.router — pure-platform membership edges.
 *
 *   GET    /api/v1/entities/team_member/list     → paginated list
 *   POST   /api/v1/entities/team_member          → add a member
 *   DELETE /api/v1/entities/team_member/:uuid    → remove (soft-delete)
 *   POST   /api/v1/entities/team_member/:uuid/restore → restore
 */
import { z } from "zod";
import { Permission } from "@primebrick/sdk";
import { makeEntityRouter } from "../../../http/entity-router.js";
import { entityWriteBody } from "../../../http/entity-write.js";
import { teamMemberMeta } from "../../../modules/auth/team-members.meta.js";
import { TeamMemberEntity } from "../../../modules/auth/team_member_entity.js";
import { getTeamMembersService } from "../../../modules/auth/services/team-members.service.js";

const CreateBodySchema = entityWriteBody(z.object({
  team_uuid: z.string().uuid(),
  user_profile_uuid: z.string().uuid(),
}));

const UpdateBodySchema = entityWriteBody(z.object({
  version: z.union([z.number().int().min(0), z.bigint()]).optional(),
}));

export function teamMembersRouter() {
  return makeEntityRouter({
    entityName: "team_member",
    entity: TeamMemberEntity,
    meta: teamMemberMeta,
    service: getTeamMembersService(),
    permissions: {
      meta: [Permission.TEAM_MEMBER_READ_ALL, Permission.TEAM_MEMBER_READ_SINGLE],
      list: [Permission.TEAM_MEMBER_READ_ALL],
      get: [Permission.TEAM_MEMBER_READ_SINGLE],
      create: [Permission.TEAM_MEMBER_CREATE_SINGLE],
      update: [Permission.TEAM_MEMBER_UPDATE_SINGLE],
      delete: [Permission.TEAM_MEMBER_DELETE_SINGLE],
      restore: [Permission.TEAM_MEMBER_RESTORE_SINGLE],
      audit: [Permission.TEAM_MEMBER_READ_AUDIT],
    },
    schemas: {
      createBody: CreateBodySchema,
      updateBody: UpdateBodySchema,
    },
  });
}
