import { describe, expect, it } from "vitest";
import { pathCompatible, schemaHonestyIssue, walkSchemaProps } from "@primebrick/sdk";

import { SEND_EMAIL_PAYLOAD_SCHEMA, SendEmailSchema } from "../controllers/nats-sub/types.js";

/**
 * Empirical honesty proof for the service's declared callable contract —
 * the REAL projected JSON schema (`z.toJSONSchema(SendEmailSchema)`) is
 * walked property-by-property against the shared matrix, so a dishonest
 * name/format drift fails `pnpm test` AND the enrollment gate alike.
 */
describe("herald.send.email payload_schema", () => {
  it("every declared prop is name-vs-format honest (empirical, recursive)", () => {
    for (const { field, path, prop } of walkSchemaProps(SEND_EMAIL_PAYLOAD_SCHEMA)) {
      expect(schemaHonestyIssue(field, prop), path).toBeNull();
    }
  });

  it("language_iso is optional on the governed wire contract — absence means unknown recipient preference", () => {
    const parsed = SendEmailSchema.parse({
      request_id: "req-language-optional",
      template_code: "user_locked",
      to: ["mario.rossi@example.com"],
    });
    expect(parsed.language_iso).toBeUndefined();
    expect(SEND_EMAIL_PAYLOAD_SCHEMA["required"] ?? []).not.toContain("language_iso");
  });

  it("language_iso declares format:\"lang\" — only locale-shaped sources are mappable", () => {
    const target = SEND_EMAIL_PAYLOAD_SCHEMA["properties"] as Record<string, any>;
    const language_iso = target.language_iso;
    expect(language_iso.format).toBe("lang");
    // The ONE honest pairing — a declared BCP-47 source.
    expect(pathCompatible(language_iso, { type: "string", format: "lang" })).toBe(true);
    // Everything else is screened out — level 1 (type) or level 2 (format).
    for (const source of [
      { type: "string" },
      { type: "string", format: "uuid" },
      { type: "string", format: "email" },
      { type: "array", items: { type: "string" } },
      { type: "number" },
      target.request_id,
      target.to,
      target.entity_uuid,
    ]) {
      expect(pathCompatible(language_iso, source as Record<string, unknown>)).toBe(false);
    }
  });

  it("to accepts only email-shaped string sources, per element", () => {
    const to = (SEND_EMAIL_PAYLOAD_SCHEMA["properties"] as Record<string, any>).to;
    expect(pathCompatible(to, { type: "array", items: { type: "string", format: "email" } })).toBe(true);
    expect(pathCompatible(to, { type: "array", items: { type: "string" } })).toBe(false);
    // A scalar email source is also honest — pathCompatible's documented
    // scalar→array promotion wraps it (`v` → `[v]`) in applyPayloadMap.
    expect(pathCompatible(to, { type: "string", format: "email" })).toBe(true);
  });
});
