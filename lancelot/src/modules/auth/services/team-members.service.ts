/**
 * TeamMembersService — membership edges. Pure-platform entity service;
 * pair uniqueness (team_uuid, user_profile_uuid) is enforced at the write
 * path: re-adding an existing live membership returns the existing row,
 * never a duplicate.
 */
import { makeEntityService } from "../../../http/entity-service.js";
import { TeamMemberEntity } from "../team_member_entity.js";
import { teamMemberMeta } from "../team-members.meta.js";

export function getTeamMembersService() {
  return makeEntityService({
    entity: TeamMemberEntity,
    debugCode: "TEAM_MEMBER",
    list: {
      meta: teamMemberMeta,
      defaultSort: { key: "created_at", dir: "asc" },
    },
  });
}
