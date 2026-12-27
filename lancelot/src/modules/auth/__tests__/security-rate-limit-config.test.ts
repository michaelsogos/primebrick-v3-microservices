/**
 * security-rate-limit-config — Surface-2 distribution contracts (slice S2-B).
 *
 * End-user-shaped, zero-I/O: what the platform owner distributes to every
 * microservice through `config.get` after reading `config_entries`. The pure
 * mapping `mapSecurityRateLimitRows` is the whole contract — the DB read and
 * the NATS wire are transport; the PROOF on the real stack (rows → reply →
 * would-block events) lives in the workspace prova del 9.
 *
 * Contract source: the SDK consumer keys (sdk shared-config.ts:57-83) — the
 * snapshot key names must match what the enforcement chain reads, byte-exact.
 */
import { describe, it, expect } from "bun:test";
import { mapSecurityRateLimitRows } from "../security-rate-limit-config.js";

function rows(entries: Record<string, string>): { key: string; value: string | null }[] {
  return Object.entries(entries).map(([key, value]) => ({ key, value }));
}

describe("mapSecurityRateLimitRows — class rows typing (the admin's rows become the fleet's config)", () => {
  it("1. numeric rows become numbers, never strings — a 600-points budget the SDK can compare", () => {
    const snap = mapSecurityRateLimitRows(rows({ security_rate_limit_authed_user_points: "600" }), []);
    expect(snap.security_rate_limit_authed_user_points).toBe(600);
    expect(typeof snap.security_rate_limit_authed_user_points).toBe("number");
  });

  it("2. enforce rows become booleans — 'false' is shadow, and shadow is the seeded posture", () => {
    const snap = mapSecurityRateLimitRows(rows({ security_rate_limit_authed_enforce: "false" }), []);
    expect(snap.security_rate_limit_authed_enforce).toBe(false);
    expect(typeof snap.security_rate_limit_authed_enforce).toBe("boolean");
  });

  it("3. absent rows yield absent keys — never null, so downstream fail-open stays distinguishable", () => {
    const snap = mapSecurityRateLimitRows(rows({ security_rate_limit_authed_user_points: "600" }), []);
    expect("security_rate_limit_internal_enforce" in snap).toBe(false);
    expect(snap.security_rate_limit_internal_enforce).toBeUndefined();
  });

  it("4. invalid values degrade to absent — never a boot-fatal parse, never a garbage number", () => {
    const snap = mapSecurityRateLimitRows(rows({ security_rate_limit_authed_user_points: "abc" }), []);
    expect(snap.security_rate_limit_authed_user_points).toBeUndefined();
  });

  it("4b. trusted_proxies empty string passes through — '' is a valid value (no trusted proxies), not a missing row", () => {
    // regression: dropping '' threw in the SDK reader and failed the whole
    // auth-public class open — login enforcement down, measured live 2026-12-27.
    const snap = mapSecurityRateLimitRows(rows({ security_rate_limit_trusted_proxies: "" }), []);
    expect(snap.security_rate_limit_trusted_proxies).toBe("");
    expect("security_rate_limit_trusted_proxies" in snap).toBe(true);
  });

  it("7. enforce accepts only the literal 'true' — a typo must never switch blocking on", () => {
    const upper = mapSecurityRateLimitRows(rows({ security_rate_limit_authed_enforce: "TRUE" }), []);
    expect(upper.security_rate_limit_authed_enforce).toBe(false);
    const yes = mapSecurityRateLimitRows(rows({ security_rate_limit_authed_enforce: "yes" }), []);
    expect(yes.security_rate_limit_authed_enforce).toBe(false);
    const on = mapSecurityRateLimitRows(rows({ security_rate_limit_authed_enforce: "true" }), []);
    expect(on.security_rate_limit_authed_enforce).toBe(true);
  });

  it("8. all 14 Surface-2 keys map with the exact names the SDK enforcement chain consumes", () => {
    const snap = mapSecurityRateLimitRows(
      rows({
        security_rate_limit_authed_user_points: "600",
        security_rate_limit_authed_user_duration_sec: "300",
        security_rate_limit_authed_user_block_sec: "300",
        security_rate_limit_authed_enforce: "false",
        security_rate_limit_internal_key_points: "2000",
        security_rate_limit_internal_key_duration_sec: "300",
        security_rate_limit_internal_key_block_sec: "60",
        security_rate_limit_internal_enforce: "false",
        security_rate_limit_webhook_user_points: "5",
        security_rate_limit_webhook_user_duration_sec: "300",
        security_rate_limit_webhook_user_block_sec: "900",
        security_rate_limit_webhook_ip_points: "50",
        security_rate_limit_webhook_ip_duration_sec: "300",
        security_rate_limit_webhook_enforce: "false",
      }),
      [],
    );
    expect(snap.security_rate_limit_authed_user_points).toBe(600);
    expect(snap.security_rate_limit_authed_user_duration_sec).toBe(300);
    expect(snap.security_rate_limit_authed_user_block_sec).toBe(300);
    expect(snap.security_rate_limit_authed_enforce).toBe(false);
    expect(snap.security_rate_limit_internal_key_points).toBe(2000);
    expect(snap.security_rate_limit_internal_key_duration_sec).toBe(300);
    expect(snap.security_rate_limit_internal_key_block_sec).toBe(60);
    expect(snap.security_rate_limit_internal_enforce).toBe(false);
    expect(snap.security_rate_limit_webhook_user_points).toBe(5);
    expect(snap.security_rate_limit_webhook_user_duration_sec).toBe(300);
    expect(snap.security_rate_limit_webhook_user_block_sec).toBe(900);
    expect(snap.security_rate_limit_webhook_ip_points).toBe(50);
    expect(snap.security_rate_limit_webhook_ip_duration_sec).toBe(300);
    expect(snap.security_rate_limit_webhook_enforce).toBe(false);
  });
});

describe("mapSecurityRateLimitRows — route-override passthrough (dynamic rows reach the fleet)", () => {
  it("5. a route-override row passes through under its exact dynamic key — the SDK composes the lookup", () => {
    const snap = mapSecurityRateLimitRows(
      [],
      rows({ security_rate_limit_route_export_massivo_points: "50" }),
    );
    expect((snap as Record<string, unknown>)["security_rate_limit_route_export_massivo_points"]).toBe(50);
  });

  it("5b. override duration/block triplets pass through complete — a route budget is usable end-to-end", () => {
    const snap = mapSecurityRateLimitRows(
      [],
      rows({
        security_rate_limit_route_export_massivo_points: "50",
        security_rate_limit_route_export_massivo_duration_sec: "300",
        security_rate_limit_route_export_massivo_block_sec: "600",
      }),
    );
    const rec = snap as Record<string, unknown>;
    expect(rec["security_rate_limit_route_export_massivo_duration_sec"]).toBe(300);
    expect(rec["security_rate_limit_route_export_massivo_block_sec"]).toBe(600);
  });

  it("6. keys outside the security_rate_limit_route_ perimeter never pass — the passthrough is closed", () => {
    const snap = mapSecurityRateLimitRows(
      [],
      rows({
        security_rate_limit_route_export_massivo_points: "50",
        some_other_config_key: "1",
        security_mass_export_threshold: "250",
      }),
    );
    const rec = snap as Record<string, unknown>;
    expect("some_other_config_key" in rec).toBe(false);
    expect("security_mass_export_threshold" in rec).toBe(false);
  });

  it("6b. invalid override values drop the single key, never the whole batch", () => {
    const snap = mapSecurityRateLimitRows(
      [],
      rows({
        security_rate_limit_route_export_massivo_points: "abc",
        security_rate_limit_route_export_massivo_duration_sec: "300",
      }),
    );
    const rec = snap as Record<string, unknown>;
    expect("security_rate_limit_route_export_massivo_points" in rec).toBe(false);
    expect(rec["security_rate_limit_route_export_massivo_duration_sec"]).toBe(300);
  });
});
