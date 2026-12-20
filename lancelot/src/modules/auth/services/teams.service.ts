/**
 * TeamsService — pure-platform entity service (no IdP sync: teams are a
 * Primebrick-native containment concept, census 2026-12-20 — nothing in the
 * platform consumes Casdoor groups). The generic CRUD binding carries every
 * guarantee (RETURNING rows, optimistic lock, audit trail, cache port).
 */
import { getSession } from "@primebrick/sdk";
import { makeEntityService } from "../../../http/entity-service.js";
import { TeamEntity } from "../team_entity.js";
import { teamMeta } from "../teams.meta.js";
import { OrganizationsService } from "./organizations.service.js";

export function getTeamsService() {
  const inner = makeEntityService({
    entity: TeamEntity,
    debugCode: "TEAM",
    list: {
      meta: teamMeta,
      defaultSort: { key: "created_at", dir: "asc" },
    },
  });
  return {
    ...inner,
    // org tenancy is server-derived, never client-input: a team belongs to
    // the caller's platform org by construction. An explicit org_uuid in the
    // write body is honored only when it resolves to the same org (the admin
    // console may pass it); a foreign org_uuid is a validation failure, not
    // a silent cross-tenant write.
    create: async (...args: Parameters<typeof inner.create>) => {
      const [body, tx] = args as [Record<string, unknown>, unknown];
      const idpOrg = getSession()?.idpOrg;
      if (!idpOrg) throw new Error("TEAM_ORG_CONTEXT_MISSING — team writes require an org-scoped session");
      const org = await new OrganizationsService().resolveByOrgName(idpOrg);
      if (!org) throw new Error(`TEAM_ORG_UNRESOLVED — no platform org for idp org "${idpOrg}"`);
      const incoming = body.org_uuid as string | undefined;
      if (incoming && incoming !== org.uuid) {
        throw new Error("TEAM_ORG_MISMATCH — a team cannot be written into a foreign org");
      }
      return inner.create({ ...body, org_uuid: org.uuid } as never, tx as never);
    },
  };
}
