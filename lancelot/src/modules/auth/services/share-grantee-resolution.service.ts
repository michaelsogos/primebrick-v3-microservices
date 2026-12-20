/**
 * ShareGranteeResolutionService — the sharing dialog's grantee lookup
 * (feature-drive-file-explorer S-SHARE, ratifica Q1=A/Q6=B). Privacy shape
 * by construction: EXACT-match resolution only — the caller must type the
 * full username, email, team code, or team name. There is no substring
 * search and no directory browsing: a mistyped query resolves to nothing,
 * never to a neighbor. Tenant shape: users resolve within the caller's
 * IdP org; teams within the caller's platform org; "org" is the caller's
 * own org row — cross-tenant resolution does not exist.
 */
import { makeEntityService } from "../../../http/entity-service.js";
import { TeamEntity } from "../team_entity.js";
import { teamMeta } from "../teams.meta.js";
import { getUserService } from "./user.service.js";
import { OrganizationsService } from "./organizations.service.js";

export type ResolvedGrantee = {
  uuid: string;
  display: string;
  detail?: string;
};

export class ShareGranteeResolutionService {
  private teamsSvc = makeEntityService<Record<string, unknown>>({
    entity: TeamEntity as never,
    list: {
      meta: teamMeta,
      defaultSort: { key: "created_at", dir: "asc" },
    },
  });

  /** Exact username-or-email within the caller's IdP org. */
  async resolveUser(query: string, callerIdpOrg: string | undefined): Promise<ResolvedGrantee | null> {
    if (!callerIdpOrg) return null;
    const hit = await getUserService().getByLoginIdentity(query.trim(), callerIdpOrg);
    if (!hit) return null;
    // display always carries the username — the recognizability contract of
    // the sharing dialog: the grantor must SEE the identity they typed, never
    // a bare display name two people can share.
    const display = hit.display_name && hit.idp_username
      ? `${hit.display_name} · ${hit.idp_username}`
      : (hit.idp_username ?? hit.display_name ?? query);
    return { uuid: hit.uuid, display, detail: hit.email };
  }

  /** The caller's own org — the one-click "whole organization" grantee. */
  async resolveOwnOrg(callerIdpOrg: string | undefined): Promise<ResolvedGrantee | null> {
    if (!callerIdpOrg) return null;
    const org = await new OrganizationsService().resolveByOrgName(callerIdpOrg);
    if (!org) return null;
    return { uuid: org.uuid, display: (org as unknown as { name?: string }).name ?? callerIdpOrg };
  }

  /** Exact team code or exact team name within the caller's platform org. */
  async resolveTeam(query: string, callerIdpOrg: string | undefined): Promise<ResolvedGrantee | null> {
    if (!callerIdpOrg) return null;
    const org = await new OrganizationsService().resolveByOrgName(callerIdpOrg);
    if (!org) return null;
    const q = query.trim();
    const rows = await this.teamsSvc.list({
      filters: [{ field: "org_uuid", op: "=", value: org.uuid }],
      page_size: 250,
    } as never);
    const hit = (rows.rows as Array<{ uuid: string; code?: string; name?: string }>).find(
      (t) => t.code === q || t.name === q,
    );
    return hit ? { uuid: hit.uuid, display: hit.name ?? hit.code ?? q, detail: hit.code } : null;
  }
}
