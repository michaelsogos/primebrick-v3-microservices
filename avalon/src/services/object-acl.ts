/**
 * ObjectAclService — additive ACL resolution over avalon.object_grants
 * (S-GRANTS, feature-drive-file-explorer — ratifiche utente verbatim
 * 2026-12-20, BINDING):
 *
 *  - rights vocabulary: read / write / delete / share — delete SEPARATE from
 *    write, share gates the granting act itself
 *  - grantee vocabulary: user / org / team — NEVER role: RBAC decides
 *    capability, ACL decides rows, orthogonal pure systems
 *  - pure additive model: no deny rows exist — the effective rights are the
 *    UNION of every matching grant; absence is NULL, never a denial
 *  - owner-ALL: the object owner always carries the four rights; the namespace
 *    owner carries them over the whole namespace contents (the disk is his)
 *  - inheritance: folders are virtual key prefixes — a grant on
 *    (namespace_uuid, prefix) covers every object whose key lives under it,
 *    resolved AT ACCESS TIME against the live key (never copied): the
 *    effective rights are object grants + ancestor-prefix grants, unioned
 *  - 'team' grantee rows resolve through the caller-supplied team membership
 *    (S-SHARE: the BE resolves team_uuids at proxy time — header doctrine)
 *
 * This resolver never decides transport outcomes — it computes rights. The
 * enforcement call sites (bytepath, files-browser) turn absence into the
 * existence-hiding 404 the model demands.
 */
import { runWithSession } from "@primebrick/sdk";
import { DomainService, Filter, Project, field } from "@primebrick/dal-pg";
import { actorSession, entityActor } from "../db/entity-repo.js";
import { ObjectGrantEntity } from "../domain/entities/object_grant_entity.js";

export const ACL_RIGHTS = ["read", "write", "delete", "share"] as const;
export type AclRight = (typeof ACL_RIGHTS)[number];

/** Every prefix of the key that can carry an inheritable grant, root included:
 *  'a/b/c.pdf' → ['', 'a/', 'a/b/']. A key at root inherits the root only. */
export function ancestorPrefixes(key: string): string[] {
  const out = [""];
  const parts = key.split("/");
  let acc = "";
  // the last segment is the file name — never a folder of itself
  for (let i = 0; i < parts.length - 1; i++) {
    acc += `${parts[i]}/`;
    out.push(acc);
  }
  return out;
}

type GrantRow = {
  object_uuid: string | null;
  namespace_uuid: string | null;
  prefix: string | null;
  grantee_type: string;
  grantee_id: string;
  rights: string[];
};

/** Does this grant row name the user — directly, through his org, or through
 *  one of his teams? Team membership rides the AuthUser header doctrine:
 *  resolved by the BE at proxy time, consumed here without cross-schema reads
 *  (S-SHARE ratifica Q6=B — teams really work). */
function grantMatchesUser(row: GrantRow, userUuid: string, orgUuid: string | null, teamUuids: readonly string[]): boolean {
  if (row.grantee_type === "user") return row.grantee_id === userUuid;
  if (row.grantee_type === "org") return orgUuid != null && row.grantee_id === orgUuid;
  if (row.grantee_type === "team") return teamUuids.includes(row.grantee_id);
  return false;
}

export class ObjectAclService extends DomainService<ObjectGrantEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: ObjectGrantEntity,
      actor: entityActor,
      list: { searchableKeys: [], filterableKeys: new Set(["uuid", "object_uuid", "namespace_uuid"]) },
    });
  }

  private async grantsForObject(objectUuid: string, actor: string): Promise<GrantRow[]> {
    const rows = await runWithSession(actorSession(actor), () =>
      this.svc.query<GrantRow>(null, {
        filters: [Filter.fieldValue(field(ObjectGrantEntity, "object_uuid"), "=", objectUuid)],
      }),
    );
    return (rows ?? []) as GrantRow[];
  }

  private async grantsForNamespace(namespaceUuid: string, actor: string): Promise<GrantRow[]> {
    const rows = await runWithSession(actorSession(actor), () =>
      this.svc.query<GrantRow>(null, {
        filters: [Filter.fieldValue(field(ObjectGrantEntity, "namespace_uuid"), "=", namespaceUuid)],
      }),
    );
    return (rows ?? []) as GrantRow[];
  }

  /** The effective rights of ONE user over ONE object — the additive union of
   *  ownership, object grants, and ancestor-prefix grants. Pure function over
   *  the rows: the caller supplies ownership facts, this resolves the rest. */
  async resolveObjectRights(input: {
    objectUuid: string;
    objectKey: string;
    objectOwnerUserUuid: string | null;
    namespaceUuid: string;
    namespaceOwnerUserUuid: string | null;
    userUuid: string;
    orgUuid: string | null;
    teamUuids?: readonly string[];
  }, actor: string): Promise<Set<AclRight>> {
    const teamUuids = input.teamUuids ?? [];
    const rights = new Set<AclRight>();
    // owner-ALL — the object owner and the namespace owner both carry the
    // four rights implicitly, never through rows
    if (input.objectOwnerUserUuid === input.userUuid || input.namespaceOwnerUserUuid === input.userUuid) {
      for (const r of ACL_RIGHTS) rights.add(r);
      return rights;
    }
    const ancestors = new Set(ancestorPrefixes(input.objectKey));
    const [objectGrants, prefixGrants] = await Promise.all([
      this.grantsForObject(input.objectUuid, actor),
      this.grantsForNamespace(input.namespaceUuid, actor),
    ]);
    for (const row of objectGrants) {
      if (!grantMatchesUser(row, input.userUuid, input.orgUuid, teamUuids)) continue;
      for (const r of row.rights ?? []) if ((ACL_RIGHTS as readonly string[]).includes(r)) rights.add(r as AclRight);
    }
    for (const row of prefixGrants) {
      if (row.object_uuid != null) continue; // object-shaped rows never carry a namespace target
      if (row.prefix == null || !ancestors.has(row.prefix)) continue;
      if (!grantMatchesUser(row, input.userUuid, input.orgUuid, teamUuids)) continue;
      for (const r of row.rights ?? []) if ((ACL_RIGHTS as readonly string[]).includes(r)) rights.add(r as AclRight);
    }
    return rights;
  }

  /** The rights a user can exercise at a key path inside a namespace BEFORE
   *  any object exists there — the upload write-gate. The union covers prefix
   *  grants on every ancestor (root included); when an object already sits at
   *  the key (a new-version write), its object grants join the union — the
   *  caller passes them in after resolving the dup. */
  async resolvePathRights(input: {
    namespaceUuid: string;
    namespaceOwnerUserUuid: string | null;
    key: string;
    userUuid: string;
    orgUuid: string | null;
    teamUuids?: readonly string[];
    existingObjectUuid?: string | null;
  }, actor: string): Promise<Set<AclRight>> {
    const teamUuids = input.teamUuids ?? [];
    const rights = new Set<AclRight>();
    if (input.namespaceOwnerUserUuid === input.userUuid) {
      for (const r of ACL_RIGHTS) rights.add(r);
      return rights;
    }
    const ancestors = new Set(ancestorPrefixes(input.key));
    const prefixGrants = await this.grantsForNamespace(input.namespaceUuid, actor);
    for (const row of prefixGrants) {
      if (row.object_uuid != null || row.prefix == null || !ancestors.has(row.prefix)) continue;
      if (!grantMatchesUser(row, input.userUuid, input.orgUuid, teamUuids)) continue;
      for (const r of row.rights ?? []) if ((ACL_RIGHTS as readonly string[]).includes(r)) rights.add(r as AclRight);
    }
    if (input.existingObjectUuid) {
      const objectGrants = await this.grantsForObject(input.existingObjectUuid, actor);
      for (const row of objectGrants) {
        if (!grantMatchesUser(row, input.userUuid, input.orgUuid, teamUuids)) continue;
        for (const r of row.rights ?? []) if ((ACL_RIGHTS as readonly string[]).includes(r)) rights.add(r as AclRight);
      }
    }
    return rights;
  }
}

/** Singleton — construction does no I/O (lazy DAL resolution by doctrine). */
export const objectAclService = new ObjectAclService();

/** The actor string shapes in the bytepath are legacy-mixed ('user:<uuid>'
 *  from the explorer, bare '<uuid>' from the generic surface, 'system' for
 *  machine paths). ACL enforcement keys on the human identity only — machine
 *  provenance is the orthogonal system-credential path (ratifica T3) and is
 *  never user-shaped. Returns null for non-user actors. */
export function actorUserUuid(actor: string | null | undefined): string | null {
  if (!actor) return null;
  if (actor.startsWith("user:")) return actor.slice(5);
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(actor)) return actor;
  return null;
}
