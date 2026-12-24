/**
 * Register every @Entity class so database patch tooling can scan them
 * (`db:meta:compare`, `db:check`, `partitionMaintenance`, dbPatches).
 */
import "reflect-metadata";

import { ConfigEntryEntity } from "./config_entry_entity.js";
import { NamespaceEntity } from "./namespace_entity.js";
import { ObjectEntity } from "./object_entity.js";
import { ObjectVersionEntity } from "./object_version_entity.js";
import { ObjectGrantEntity } from "./object_grant_entity.js";
import { ShareLinkEntity } from "./share_link_entity.js";
import { AccessTicketEntity } from "./access_ticket_entity.js";
import { ScanEventEntity } from "./scan_event_entity.js";
import { QuarantineCaseEntity } from "./quarantine_case_entity.js";
import { PublicAssetEntity } from "./public_asset_entity.js";
import { NotificationRuleEntity } from "./notification_rule_entity.js";
import { S3CredentialEntity } from "./s3_credential_entity.js";
import { MultipartUploadEntity } from "./multipart_upload_entity.js";
import { VaultEntryEntity } from "./vault_entry_entity.js";
import { UserKeyEntity } from "./user_key_entity.js";
import { PasskeyEnvelopeEntity } from "./passkey_envelope_entity.js";
import { UserVaultEntryEntity } from "./user_vault_entry_entity.js";
import { VaultConfigEntryEntity } from "./vault_config_entry_entity.js";
import { RetentionPolicyEntity } from "./retention_policy_entity.js";
import { QuotaPolicyEntity } from "./quota_policy_entity.js";

export const ENTITY_REGISTRY = [
  ConfigEntryEntity,
  NamespaceEntity,
  ObjectEntity,
  ObjectVersionEntity,
  ObjectGrantEntity,
  AccessTicketEntity,
  ScanEventEntity,
  QuarantineCaseEntity,
  PublicAssetEntity,
  NotificationRuleEntity,
  S3CredentialEntity,
  MultipartUploadEntity,
  VaultEntryEntity,
  UserKeyEntity,
  PasskeyEnvelopeEntity,
  UserVaultEntryEntity,
  VaultConfigEntryEntity,
  RetentionPolicyEntity,
  QuotaPolicyEntity,
  ShareLinkEntity,
] as const;

export {
  ConfigEntryEntity,
  NamespaceEntity,
  ObjectEntity,
  ObjectVersionEntity,
  ObjectGrantEntity,
  AccessTicketEntity,
  ScanEventEntity,
  QuarantineCaseEntity,
  PublicAssetEntity,
  NotificationRuleEntity,
  S3CredentialEntity,
  MultipartUploadEntity,
  VaultEntryEntity,
  ShareLinkEntity,
};
