/**
 * TeamMembershipResolutionService — the proxy-time resolution of a user's
 * team memberships (feature-drive-file-explorer S-SHARE, ratifica Q6=B:
 * teams must really work). Same doctrine as `org_uuid` propagation: the BE
 * resolves once per hop (entity reads are `@Cached`), the result rides the
 * sealed AuthUser headers, downstream services consume `team_uuids` without
 * cross-schema reads.
 *
 * Failure posture: a resolution failure must NEVER break the proxy hop —
 * the caller degrades to team-less (grants by team simply do not match),
 * and the failure is logged, never silent.
 */
import { makeEntityService } from "../../../http/entity-service.js";
import { TeamMemberEntity } from "../team_member_entity.js";
import { teamMemberMeta } from "../team-members.meta.js";

export class TeamMembershipResolutionService {
  private svc = makeEntityService<Record<string, unknown>>({
    entity: TeamMemberEntity as never,
    list: {
      meta: teamMemberMeta,
      defaultSort: { key: "created_at", dir: "asc" },
    },
  });

  /** Distinct live team UUIDs the user belongs to. Empty for team-less users. */
  async resolveTeamUuids(userProfileUuid: string): Promise<string[]> {
    const result = await this.svc.list({
      filters: [{ field: "user_profile_uuid", op: "=", value: userProfileUuid }],
      page_size: 250,
    } as never);
    const uuids = new Set<string>();
    for (const row of result.rows as Array<{ team_uuid?: string }>) {
      if (row.team_uuid) uuids.add(row.team_uuid);
    }
    return [...uuids];
  }
}
