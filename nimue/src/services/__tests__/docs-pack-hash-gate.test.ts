/**
 * Docs-pack hash gate — the pull decision contract (R.52).
 *
 * End-user result under test: nimue pulls a documentation pack ONLY when
 * the announced hash is new or changed — never on every frame, never when
 * nothing is declared, never twice for concurrent frames of two instances
 * carrying the same hash. A failed pull never closes the gate, so the
 * next frame retries: convergence is rendezvous-by-repetition, the retry
 * train is extinct.
 */
import { describe, it, expect } from "vitest";
import { DocsPackHashGate } from "../docs-pack-hash-gate.js";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

describe("DocsPackHashGate", () => {
  it("first frame with a hash opens the gate — the pack must be pulled once", () => {
    const gate = new DocsPackHashGate();
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(true);
  });

  it("a frame WITHOUT hash never opens the gate — undeclared packs are never pulled", () => {
    const gate = new DocsPackHashGate();
    expect(gate.tryBeginPull("galahad", undefined)).toBe(false);
  });

  it("same hash after a successful ingest closes the gate — steady state is zero pulls", () => {
    const gate = new DocsPackHashGate();
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(true);
    gate.recordIngest("herald", HASH_A);
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(false);
  });

  it("a changed hash reopens the gate — real changes are pulled exactly once", () => {
    const gate = new DocsPackHashGate();
    gate.tryBeginPull("herald", HASH_A);
    gate.recordIngest("herald", HASH_A);
    expect(gate.tryBeginPull("herald", HASH_B)).toBe(true);
    gate.recordIngest("herald", HASH_B);
    expect(gate.tryBeginPull("herald", HASH_B)).toBe(false);
  });

  it("a FAILED pull never closes the gate — the next frame retries (no retry train needed)", () => {
    const gate = new DocsPackHashGate();
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(true);
    gate.abandonPull("herald");
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(true);
  });

  it("multi-instance concurrency: while the first pull is in flight, the sibling's identical frame is refused", () => {
    const gate = new DocsPackHashGate();
    // Two instances of herald announce the same hash milliseconds apart —
    // the second MUST NOT start a second pull before the first lands.
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(true);
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(false);
    // and once the first ingest lands, the converged hash refuses everything.
    gate.recordIngest("herald", HASH_A);
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(false);
  });

  it("an in-flight pull that fails frees the sibling retry — failure never deadlocks the fleet", () => {
    const gate = new DocsPackHashGate();
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(true);
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(false);
    gate.abandonPull("herald");
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(true);
  });

  it("forget() on unregister resets the gate — a re-registered service is re-evaluated honestly", () => {
    const gate = new DocsPackHashGate();
    gate.tryBeginPull("herald", HASH_A);
    gate.recordIngest("herald", HASH_A);
    gate.forget("herald");
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(true);
  });

  it("forget() also clears a dangling in-flight mark", () => {
    const gate = new DocsPackHashGate();
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(true);
    gate.forget("herald");
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(true);
  });

  it("gates are independent per service", () => {
    const gate = new DocsPackHashGate();
    gate.tryBeginPull("herald", HASH_A);
    gate.recordIngest("herald", HASH_A);
    expect(gate.tryBeginPull("chancellor", HASH_A)).toBe(true);
    expect(gate.tryBeginPull("herald", HASH_A)).toBe(false);
  });
});
