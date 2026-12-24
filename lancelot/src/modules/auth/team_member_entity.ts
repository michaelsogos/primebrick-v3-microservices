/**
 * `team_members` — membership edge between a team and a user profile
 * (feature-drive-file-explorer S-SHARE). The pair (team_uuid,
 * user_profile_uuid) is the semantic key — enforced at the service layer
 * (re-adding an existing membership is idempotent, never a duplicate row).
 *
 * Reads are hot: the BE resolves team membership at proxy time for every
 * authenticated hop — `@Cached` keeps the resolution cheap, and the cache
 * invalidation rides the standard entity-change machinery.
 */
import type { UUID } from "@primebrick/dal-pg";
import {
  Column,
  PublicEntity,
  Key,
  AuditTrail,
  EntityBase,
  Auditable,
  Deletable,
} from "@primebrick/dal-pg";
import { Cached } from "@primebrick/sdk";

@PublicEntity("team_members")
@AuditTrail()
@Cached(300_000)
export class TeamMemberEntity
  extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  team_uuid!: UUID;

  @Column({ pgType: "uuid", nullable: false })
  user_profile_uuid!: UUID;
}
