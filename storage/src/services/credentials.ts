/**
 * S3 credential lifecycle — M2M machine identity issuance and governance.
 *
 * Contract binding (storage-contract.json credential_governance): the
 * credential IS the actor — never impersonates a user; permissions are the
 * closed `storage.*` vocabulary attached to the credential itself; the secret
 * is generated server-side, shown ONCE at issuance, stored FLE-sealed
 * (born-secured column — never plaintext at rest by construction), recovery
 * is rotation-only. Creation grant rule: a creator may grant only permissions
 * they themselves hold (platform admins exempt).
 *
 * Lifecycle transitions are service-layer guarded ops (contract
 * lifecycle_enforcement note): the action validates the reason against the
 * closed vocabulary and writes status + status_reason atomically — never a
 * consumer workaround, the ReasonOf vocabulary is enforced here at the
 * domain boundary.
 */
import { randomBytes } from "node:crypto";
import { DomainService, Filter, field } from "@primebrick/dal-pg";
import { entityActor } from "../db/entity-repo.js";
import { S3CredentialEntity } from "../domain/entities/s3_credential_entity.js";
import { NamespaceEntity } from "../domain/entities/namespace_entity.js";

export class CredentialError extends Error {
  constructor(
    public status: number,
    internalCode: string,
    message: string,
  ) {
    super(message);
    this.name = "CredentialError";
    this.internal_code = internalCode;
  }
  internal_code: string;
}

/** Closed permission vocabulary — credentials may carry storage.* only. */
const GRANTABLE = /^storage\.[a-z_]+(\.[a-z_]+)*$/;
/** Permissions never grantable to machine credentials (MFA step-up only). */
const NEVER_GRANTABLE = new Set(["storage.bypass_governance", "storage.purge_quarantine"]);
/** Closed suspension reason vocabulary (contract credential_governance). */
const SUSPENSION_REASONS = new Set(["precaution", "abuse_suspected", "owner_request"]);

function generateAccessKeyId(): string {
  // AWS-shaped: 20 chars uppercase alphanumeric — recognisable in audits.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const bytes = randomBytes(20);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

function generateSecretKey(): string {
  // 40 chars base64url-ish — 240 bits of entropy, URL-safe by construction.
  return randomBytes(30).toString("base64url");
}

export interface ActorContext {
  actor: string;
  orgUuid: string | null;
  permissions: readonly string[];
  isAdmin: boolean;
}

export class CredentialService extends DomainService<S3CredentialEntity & Record<string, unknown>> {
  constructor() {
    super({
      entity: S3CredentialEntity,
      actor: entityActor,
      list: { searchableKeys: ["label", "access_key_id"], filterableKeys: new Set(["uuid", "access_key_id", "status", "namespace_uuid"]) },
    });
  }

  /** Issue a fresh M2M credential — the secret leaves the server exactly once,
   *  in this response. The write seals it FLE-side by construction. */
  async issue(input: {
    label: string;
    permissions: readonly string[];
    namespace_code?: string;
    expires_at?: string;
    actorCtx: ActorContext;
  }): Promise<{ uuid: string; access_key_id: string; secret_key: string; expires_at: string | null }> {
    const { actorCtx } = input;
    // Permission grant validation — closed vocabulary + never-grantable set +
    // creator-subset rule (admin exempt per contract).
    for (const perm of input.permissions) {
      if (!GRANTABLE.test(perm)) {
        throw new CredentialError(400, "CREDENTIAL_PERMISSION_FOREIGN", `permission '${perm}' is outside the storage.* vocabulary — credentials carry storage permissions only`);
      }
      if (NEVER_GRANTABLE.has(perm)) {
        throw new CredentialError(400, "CREDENTIAL_PERMISSION_STEPUP_ONLY", `permission '${perm}' is MFA step-up only — never grantable to machine credentials`);
      }
      if (!actorCtx.isAdmin && !actorCtx.permissions.includes(perm)) {
        throw new CredentialError(403, "CREDENTIAL_GRANT_ABOVE_CREATOR", `cannot grant '${perm}' — the creator does not hold it (admin exempt per contract)`);
      }
    }
    if (input.permissions.length === 0) {
      throw new CredentialError(400, "CREDENTIAL_PERMISSIONS_REQUIRED", "at least one storage.* permission is required — a permissionless credential is a dead machine");
    }

    // Namespace scoping — resolve the code to its tenant-pinned row.
    let namespaceUuid: string | null = null;
    if (input.namespace_code) {
      const ns = await this.svcFor(NamespaceEntity as never).find<{ uuid: string; org_uuid: string | null }>(null, {
        filters: [Filter.fieldValue(field(NamespaceEntity, "code"), "=", input.namespace_code)],
        throwIfNotFound: false,
      });
      if (!ns) {
        throw new CredentialError(404, "CREDENTIAL_NAMESPACE_UNKNOWN", `namespace '${input.namespace_code}' does not exist`);
      }
      namespaceUuid = ns.uuid;
    }

    const accessKeyId = generateAccessKeyId();
    const secretKey = generateSecretKey();
    const row = await this.svcFor(S3CredentialEntity as never).create({
      label: input.label,
      org_uuid: actorCtx.orgUuid,
      namespace_uuid: namespaceUuid,
      access_key_id: accessKeyId,
      // Plaintext here — the born-secured write path seals it before rest.
      secret_key_ciphertext: secretKey,
      status: "active",
      expires_at: input.expires_at ? new Date(input.expires_at) : null,
      permissions: [...input.permissions],
    } as never);
    const uuid = (row as { uuid?: string }).uuid;
    if (!uuid) throw new CredentialError(500, "CREDENTIAL_ISSUANCE_INCOMPLETE", "issuance committed but the row uuid was not returned");
    return { uuid, access_key_id: accessKeyId, secret_key: secretKey, expires_at: input.expires_at ?? null };
  }

  /** Suspend a credential — service-layer guarded transition with the closed
   *  reason vocabulary. Suspended is reversible (reactivation is a separate
   *  governed transition); revoked is terminal per contract. */
  async suspend(input: { uuid: string; reason: string }): Promise<{ uuid: string; status: string }> {
    if (!SUSPENSION_REASONS.has(input.reason)) {
      throw new CredentialError(400, "CREDENTIAL_REASON_FOREIGN", `suspension reason must be one of ${[...SUSPENSION_REASONS].join("/")} — closed vocabulary`);
    }
    const row = await this.svcFor(S3CredentialEntity as never).find<{ uuid: string; status: string }>(null, {
      filters: [Filter.fieldValue(field(S3CredentialEntity, "uuid"), "=", input.uuid)],
      throwIfNotFound: true,
    });
    if (!row) {
      throw new CredentialError(404, "CREDENTIAL_UNKNOWN", "credential not found");
    }
    if (row.status === "revoked") {
      throw new CredentialError(409, "CREDENTIAL_TERMINAL_STATE", "revoked is terminal — no transitions out of it per contract");
    }
    if (row.status === "suspended") {
      throw new CredentialError(409, "CREDENTIAL_ALREADY_SUSPENDED", "credential is already suspended");
    }
    await this.svcFor(S3CredentialEntity as never).update(input.uuid, {
      status: "suspended",
      status_reason: input.reason,
    } as never);
    return { uuid: input.uuid, status: "suspended" };
  }
}

export const credentialService = new CredentialService();
