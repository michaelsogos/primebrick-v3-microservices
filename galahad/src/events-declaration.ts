/**
 * Emitted-event self-declaration — persisted verbatim in
 * service_registry.endpoints.events. The KMS mesh events are pull-triggers
 * by ratified doctrine (piece 1): they carry the subject ONLY, never key
 * material — every consumer pulls the truth from the Redis rendezvous.
 */
import type { ModuleEventsDecl } from "@primebrick/sdk";

export const KMS_EVENTS: ModuleEventsDecl = {
  emits: [
    {
      subject: "galahad.mesh.genesis",
      label_key: "kms.events.mesh_genesis.label",
      description_key: "kms.events.mesh_genesis.description",
    },
    {
      subject: "galahad.anchor_committed",
      label_key: "kms.events.anchor_committed.label",
      description_key: "kms.events.anchor_committed.description",
    },
    {
      subject: "galahad.rotation_committed",
      label_key: "kms.events.rotation_committed.label",
      description_key: "kms.events.rotation_committed.description",
    },
    {
      subject: "galahad.rotation_retired",
      label_key: "kms.events.rotation_retired.label",
      description_key: "kms.events.rotation_retired.description",
    },
  ],
};
