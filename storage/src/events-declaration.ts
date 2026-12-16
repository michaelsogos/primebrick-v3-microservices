/**
 * Emitted-event self-declaration — persisted verbatim in
 * service_registry.endpoints.events and served on /modules (never
 * access-filtered: it is a domain vocabulary, not a route surface).
 *
 * Storage emits `avscan.scan.requested` (S4.5) — the durable scan-work
 * envelope the ephemeral avscan consumer drains.
 */
import type { ModuleEventsDecl } from "@primebrick/sdk";

export const STORAGE_EVENTS: ModuleEventsDecl = {
  emits: [
    {
      subject: "avscan.scan.requested",
      payload_schema: {
        type: "object",
        properties: {
          object_version_uuid: { type: "string", format: "uuid" },
          sha256: { type: "string" },
          size_bytes: { type: "number" },
        },
        required: ["object_version_uuid", "sha256", "size_bytes"],
      },
    },
  ],
};
