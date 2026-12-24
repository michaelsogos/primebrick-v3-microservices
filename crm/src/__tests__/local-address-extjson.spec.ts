/**
 * RED spec — whole-number coordinates rejected on the ext-json wire.
 *
 * The rpc transport parses every request body with ext-json: JSON integers
 * hydrate as native bigint. `lat`/`lng` declared plain z.number() reject a
 * whole-number coordinate (lng 2 hydrates 2n — invalid_type). Real user
 * behavior: type a coordinate without decimals → spurious validation failure.
 *
 * Wire composition measured exactly as production does it:
 *   extJsonParse(JSON.stringify(body)) → entityOnlyWriteBody(schema).parse()
 *
 * GREEN after fix: zBoundedNumber normalizes bigint→number within bounds.
 */
import { describe, it, expect } from "vitest";
import { extJsonParse } from "@primebrick/sdk";
import { LocalAddressCreateBodySchema } from "../modules/local_addresses/dto.js";
import { entityOnlyWriteBody } from "../modules/shared/validation.js";

const WriteSchema = entityOnlyWriteBody(LocalAddressCreateBodySchema);

function wireParse(body: unknown) {
  // Exactly what the rpc router produces from the request bytes.
  return WriteSchema.parse(extJsonParse(JSON.stringify(body)));
}

const BASE = {
  customer_uuid: "123e4567-e89b-42d3-a456-426614174000",
  type_uuid: "123e4567-e89b-42d3-a456-426614174001",
  street: "Via Roma 1",
  postal_code: "20100",
  city: "Milano",
  country: "IT",
};

describe("local_addresses create — ext-json coordinate boundary", () => {
  it("accepts whole-number coordinates (wire bigint) and normalizes to number", () => {
    const parsed = wireParse({ entity: { ...BASE, lat: 45, lng: 2 } });
    expect(typeof parsed.entity.lat).toBe("number");
    expect(parsed.entity.lat).toBe(45);
    expect(parsed.entity.lng).toBe(2);
  });

  it("accepts fractional coordinates unchanged", () => {
    const parsed = wireParse({ entity: { ...BASE, lat: 45.4642, lng: 2.35 } });
    expect(parsed.entity.lat).toBe(45.4642);
  });

  it("still rejects out-of-range coordinates", () => {
    expect(() => wireParse({ entity: { ...BASE, lat: 91 } })).toThrow();
    expect(() => wireParse({ entity: { ...BASE, lng: -181 } })).toThrow();
  });

  it("accepts missing coordinates (optional)", () => {
    const parsed = wireParse({ entity: { ...BASE } });
    expect(parsed.entity.lat).toBeUndefined();
  });
});
