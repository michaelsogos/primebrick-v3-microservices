/**
 * API service event census — canonical RED spec.
 *
 * End-user/admin contract: Settings → Modules and Job trigger authoring read
 * `service_registry.endpoints.events`; the USER_LOCKED semantic event must be
 * visible there exactly once, with the same schema source used for emission,
 * beside the lifecycle wildcard census. `endpoints.entities` must stay a
 * duplicate-free entity vocabulary or enrollment validation rejects it.
 */
import { describe, expect, it } from "vitest";
import { validateEventsDeclaration, validateEntitiesDeclaration } from "@primebrick/sdk";
import { apiEndpointEntities, apiEventEmissions } from "../api-event-emissions.js";
import { USER_LOCKED_SUBJECT } from "../../auth/services/user-locked-events.js";

describe("api event emissions census", () => {
  it("declares USER_LOCKED exactly once beside the lifecycle wildcard", () => {
    const emits = apiEventEmissions();
    const semantic = emits.filter((entry) => entry.subject === USER_LOCKED_SUBJECT);
    expect(semantic).toHaveLength(1);
    expect(emits.some((entry) => entry.subject === "events.api.user_profile.>")).toBe(true);
    expect(new Set(emits.map((entry) => entry.subject)).size).toBe(emits.length);
  });

  it("derives the USER_LOCKED census entry from the emission source contract", () => {
    const entry = apiEventEmissions().find((candidate) => candidate.subject === USER_LOCKED_SUBJECT);
    expect(entry).toBeTruthy();
    expect(entry?.label_key).toBe("app.events.user_locked.label");
    expect(entry?.description_key).toBe("app.events.user_locked.desc");
    expect(entry?.entity).toEqual({ entity: "user_profile", table: "user_profiles" });
    const schema = entry?.payload_schema;
    if (!schema) throw new Error("USER_LOCKED census entry must carry payload_schema");
    expect(schema.required).toEqual(expect.arrayContaining(["event", "entity", "lockout"]));
    expect(schema.required).not.toEqual(expect.arrayContaining(["notification"]));
    expect(schema.properties).toHaveProperty("event");
    expect(schema.properties).toHaveProperty("entity");
    expect(schema.properties).toHaveProperty("notification");
    expect(schema.properties).toHaveProperty("lockout");
    const notification = (schema.properties as Record<string, any>).notification;
    expect(notification.required ?? []).toEqual([]);
    expect(notification.properties).toHaveProperty("user_locale");
    expect(schema.properties).not.toHaveProperty("entity_diff");
  });

  it("passes the same enrollment validators that protect service_registry", () => {
    const emits = apiEventEmissions();
    expect(validateEventsDeclaration("api", { emits })).toBeNull();
    const entities = apiEndpointEntities(emits);
    expect(validateEntitiesDeclaration("api", entities)).toBeNull();
    expect(new Set(entities).size).toBe(entities.length);
    expect(entities).toContain("user_profile");
  });
});
