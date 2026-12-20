/**
 * `teams` — platform team entity (feature-drive-file-explorer S-SHARE,
 * ratifica utente verbatim 2026-12-20: "users sono contenuti in teams e in
 * orgs e i teams sono contenuti in orgs e contengono users").
 *
 * Why platform-DB and not Casdoor groups:
 *   - Nothing in the platform consumes Casdoor groups today (census
 *     2026-12-20 — zero usages); the group machinery would be a second
 *     source of truth with a sync problem.
 *   - Team membership resolution rides the exact `org_uuid` doctrine: the
 *     BE resolves `team_uuids` at proxy time (cached) and serializes them
 *     into the sealed AuthUser headers — downstream services resolve
 *     team-granted access without cross-schema reads and without IdP
 *     round-trips.
 *
 * Shape follows the standard Primebrick entity key convention (see
 * `organization_entity.ts`): `uuid` is the only external identifier,
 * `org_uuid` is the containment (a team belongs to exactly one org).
 */
import type { UUID } from "@primebrick/dal-pg";
import {
  Column,
  PublicEntity,
  Key,
  Unique,
  AuditTrail,
  EntityBase,
  Auditable,
  Deletable,
} from "@primebrick/dal-pg";
import { Cached } from "@primebrick/sdk";

@PublicEntity("teams")
@AuditTrail()
@Cached(300_000) // 5 min TTL — membership-resolution reads must stay cheap
export class TeamEntity
  extends Deletable(Auditable(EntityBase)) {
  @Key()
  @Column({ pgType: "uuid" })
  uuid!: UUID;

  /** The organization this team belongs to — containment per the ratified
   *  semantic model (teams are contained in orgs). */
  @Column({ pgType: "uuid", nullable: false })
  org_uuid!: UUID;

  /** Machine-stable code (unique) — the admin-facing key, never the display. */
  @Unique()
  @Column({ length: 255, nullable: false })
  code!: string;

  @Column({ length: 255, nullable: false })
  name!: string;

  @Column({ length: 2048, nullable: true })
  description?: string;
}
