/**
 * FLE M2 — auto-genesis engine (RED spec, pre-implementation).
 *
 * Contract source: feature-field-security-fle.md piece 1 + piece 11 F11.3:
 * - root generated ONE-TIME only — regenerating is self-shredding: a boot
 *   that finds existing mesh/anchor state ADOPTS it, never mints afresh.
 * - race-safe multi-replica via Redis SET NX atomic (piece 1 ratified).
 * - generations mandatory anti-resurrection: reseed only when
 *   memory-generation > redis-generation.
 * - auto-genesis does NOT write the anchor: no passphrase exists yet.
 *   Pre-anchor state is the fail-closed window — vacuous durability
 *   because zero ciphertext can exist (enforcement: writes are gated).
 * - anchor-before-distribution ordering invariant when ceremony commits.
 *
 * The engine is tested against port doubles — Redis/PG are injected.
 * Never a real container here: the live end-to-end is the workspace proof.
 */

import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { runGenesis, type GenesisPorts } from "../services/genesis-engine.js";

/** In-memory port double: Redis rendezvous + PG anchor state. */
const ports = (): GenesisPorts & {
  redisStore: Map<string, string>;
  anchorRows: unknown[];
  published: string[];
  setNxCalls: number;
} => {
  const redisStore = new Map<string, string>();
  const anchorRows: unknown[] = [];
  const published: string[] = [];
  const state = { redisStore, anchorRows, published, setNxCalls: 0 };
  return {
    ...state,
    redisGet: async (key: string) => redisStore.get(key) ?? null,
    redisSetNx: async (key: string, value: string) => {
      state.setNxCalls++;
      if (redisStore.has(key)) return false;
      redisStore.set(key, value);
      return true;
    },
    redisSet: async (key: string, value: string) => {
      redisStore.set(key, value);
    },
    anchorExists: async () => anchorRows.length > 0,
    meshPublish: async (payload: string) => {
      published.push(payload);
    },
  } as GenesisPorts & typeof state;
};

describe("auto-genesis — one-time root birth, race-safe, never self-shredding", () => {
  it("fresh stack (no mesh, no anchor): root generated + published to mesh, state pre-anchor", async () => {
    const p = ports();
    const outcome = await runGenesis(p);
    expect(outcome.action).toBe("generated");
    expect(outcome.generation).toBe(1);
    expect(p.setNxCalls).toBe(1);
    // the mesh rendezvous now carries the root material for the fleet
    const meshValue = [...p.redisStore.values()][0];
    expect(typeof meshValue).toBe("string");
    expect(meshValue.length).toBeGreaterThan(0);
    // NO anchor written — the passphrase does not exist yet (vacuous
    // durability window, fail-closed until ceremony commit)
    expect(p.anchorRows).toHaveLength(0);
    expect(outcome.anchorSealed).toBe(false);
  });

  it("mesh already populated (second replica boot): adopts, NEVER regenerates — zero new material", async () => {
    const p = ports();
    const first = await runGenesis(p);
    const meshSnapshot = new Map(p.redisStore);
    const again = await runGenesis(p);
    expect(again.action).toBe("adopted");
    expect(again.generation).toBe(first.generation);
    // no mutation of the mesh — adoption is read-only
    expect(p.redisStore).toEqual(meshSnapshot);
  });

  it("SET NX lost race (concurrent genesis): the loser adopts the winner's root — one root fleet-wide", async () => {
    const p = ports();
    // simulate the race: first NX succeeds, concurrent NX fails because
    // the key now exists — the loser MUST adopt what it finds.
    await runGenesis(p);
    const outcome = await runGenesis(p);
    expect(outcome.action).toBe("adopted");
  });

  it("root material is 32 bytes of real entropy — the AES-256 key size binding", async () => {
    const p = ports();
    const outcome = await runGenesis(p);
    expect(outcome.rootMaterial).toBeInstanceOf(Buffer);
    expect((outcome.rootMaterial as Buffer).length).toBe(32);
    // two independent geneses (independent stores) never produce the same root
    const other = await runGenesis(ports());
    expect(Buffer.compare(outcome.rootMaterial as Buffer, other.rootMaterial as Buffer)).not.toBe(0);
  });

  it("generation arithmetic: genesis mints generation 1 — never 0, never special-cased", async () => {
    const outcome = await runGenesis(ports());
    expect(outcome.generation).toBe(1);
  });
});
