/**
 * FLE M2 — anchor ceremony state machine (RED spec, pre-implementation).
 *
 * Contract source: feature-field-security-fle.md piece 11 fork(a) ratificata:
 * - Shamir 2-of-3 default: shares generated in KMS-memory, NEVER persisted
 *   in cleartext anywhere; each share emailed to its recipient with a
 *   SEPARATE short confirmation code (random token — NOT the share, so the
 *   code can be pasted/dictated without ever exposing the share).
 * - only the code FINGERPRINT lives in PG-metadata for verification.
 * - VL1 = operator engagement (copy-button-forced ack) — first ack passes.
 * - VL2 = delivery proof: K=2 confirmations = commit threshold.
 * - commit ordering invariant: anchor-before-distribution.
 * - abort-harmless pre-commit: pending state is volatile (Redis mesh);
 *   total-loss mid-ceremony means the ceremony is redone, zero damage
 *   because nothing was committed.
 * - anchor = root key wrapped WITH THE PASSPHRASE in PG (piece 1: keys die
 *   exactly when data dies); verification is intrinsic AEAD — a wrong
 *   passphrase integrity-fails, zero hash/verifier stored anywhere.
 */

import { describe, expect, it } from "vitest";
import { extJsonStringify } from "@primebrick/sdk";
import {
  CeremonyMachine,
  CeremonyStateError,
  type CeremonyPorts,
} from "../services/ceremony-machine.js";

/** In-memory port double — PG metadata, volatile pending store, mail outbox. */
const fixture = () => {
  const pgRows: Record<string, unknown>[] = [];
  const volatile = new Map<string, string>();
  const outbox: { to: string; share: string; code: string }[] = [];
  const events: string[] = [];
  const ports: CeremonyPorts = {
    pgInsert: async (row) => {
      pgRows.push(row as Record<string, unknown>);
    },
    volatileSet: async (key, value) => {
      volatile.set(key, value);
    },
    volatileGet: async (key) => volatile.get(key) ?? null,
    volatileDelete: async (key) => {
      volatile.delete(key);
    },
    sendShareEmail: async (to, share, code) => {
      outbox.push({ to, share, code });
    },
    publishEvent: async (subject) => {
      events.push(subject);
    },
    rootMaterial: () => Buffer.alloc(32, 7), // test root — ceremony wraps THIS
    writeAnchor: async (row) => {
      pgRows.push({ _kind: "anchor", ...(row as object) });
    },
  };
  return { ports, pgRows, volatile, outbox, events };
};

const RECIPIENTS = ["alice@example.com", "bob@example.com", "carol@example.com"];

describe("anchor ceremony — state machine exact, custody invariants enforced", () => {
  it("initiate generates 3 shares in-memory + emails each recipient share+separate code", async () => {
    const { ports, outbox } = fixture();
    const machine = new CeremonyMachine(ports);
    await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
    expect(outbox).toHaveLength(3);
    for (const [i, mail] of outbox.entries()) {
      expect(mail.to).toBe(RECIPIENTS[i]);
      expect(mail.share.length).toBeGreaterThan(0);
      expect(mail.code.length).toBeGreaterThan(0);
      // the confirmation code is NOT the share — it can travel/be dictated
      // without ever exposing custody material
      expect(mail.code).not.toBe(mail.share);
      expect(mail.code.length).toBeLessThan(mail.share.length);
    }
  });

  it("shares NEVER persist in cleartext — PG rows carry fingerprints/metadata only", async () => {
    const { ports, pgRows, outbox } = fixture();
    const machine = new CeremonyMachine(ports);
    await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
    const serialized = extJsonStringify(pgRows);
    for (const mail of outbox) {
      expect(serialized).not.toContain(mail.share);
      expect(serialized).not.toContain(mail.code);
    }
  });

  it("re-ratified ordering (2026-12-20): VL2 proofs are valid BEFORE the copy-ack — but threshold alone NEVER commits", async () => {
    const { ports, outbox, pgRows } = fixture();
    const machine = new CeremonyMachine(ports);
    await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
    // emails-first order: both proofs land while the operator has not copied yet
    const first = await machine.confirmVl2(1, outbox[0].code);
    expect(first.committed).toBe(false);
    const second = await machine.confirmVl2(2, outbox[1].code);
    expect(second.committed).toBe(false);
    // threshold met, no ack — NOTHING committed: the copy is mandatory
    expect(pgRows.some((r) => r._kind === "anchor")).toBe(false);
    // the ack is the commit trigger — the LAST gesture seals the ceremony
    const ack = await machine.ackVl1();
    expect(ack.committed).toBe(true);
    expect(pgRows.some((r) => r._kind === "anchor")).toBe(true);
  });

  it("post-commit the reveal refuses — the exactly-once disclosure invariant is physical", async () => {
    const { ports, outbox } = fixture();
    const machine = new CeremonyMachine(ports);
    await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
    // while live the reveal serves — the copy surface can mount days later
    const revealed = await machine.revealPassphrase();
    expect(typeof revealed).toBe("string");
    expect(revealed.length).toBeGreaterThan(0);
    await machine.confirmVl2(1, outbox[0].code);
    await machine.confirmVl2(2, outbox[1].code);
    await machine.ackVl1();
    // post-commit the volatile is scrubbed — the passphrase can never re-cross the wire
    await expect(machine.revealPassphrase()).rejects.toThrow(CeremonyStateError);
  });

  it("a stray VL2 proof with no ceremony in flight is a state error — the flow is guided, never freeform", async () => {
    const { ports, outbox } = fixture();
    const machine = new CeremonyMachine(ports);
    await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
    await machine.confirmVl2(1, outbox[0].code);
    await machine.confirmVl2(2, outbox[1].code);
    await machine.ackVl1();
    // committed — the ceremony is over; further proofs are state errors
    await expect(machine.confirmVl2(3, outbox[2].code)).rejects.toThrow(CeremonyStateError);
  });

  it("full happy path either order: ack-then-proofs AND proofs-then-ack both commit exactly at the second condition", async () => {
    // order A — the copy first (still valid: order-agnostic means BOTH work)
    {
      const { ports, pgRows, outbox, events } = fixture();
      const machine = new CeremonyMachine(ports);
      await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
      await machine.ackVl1();
      await machine.confirmVl2(1, outbox[0].code);
      expect(pgRows.some((r) => r._kind === "anchor")).toBe(false);
      const second = await machine.confirmVl2(2, outbox[1].code);
      // threshold met AND ack done — the commit fires at the second proof
      expect(second.committed).toBe(true);
      expect(pgRows.find((r) => r._kind === "anchor")).toBeTruthy();
      expect(events).toContain("galahad.anchor_committed");
    }
    // order B — the copy last (the re-ratified UX order)
    {
      const { ports, pgRows, outbox } = fixture();
      const machine = new CeremonyMachine(ports);
      await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
      await machine.confirmVl2(1, outbox[0].code);
      await machine.confirmVl2(2, outbox[1].code);
      expect(pgRows.some((r) => r._kind === "anchor")).toBe(false);
      const ack = await machine.ackVl1();
      expect(ack.committed).toBe(true);
      expect(pgRows.find((r) => r._kind === "anchor")).toBeTruthy();
    }
  });

  it("wrong VL2 code is rejected — fingerprint verification, never a stored-code compare", async () => {
    const { ports, outbox } = fixture();
    const machine = new CeremonyMachine(ports);
    await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
    await machine.ackVl1();
    await expect(machine.confirmVl2(1, "00000000-wrong-code")).rejects.toThrowError();
    // the correct code still works after a failed attempt — no burn
    await machine.confirmVl2(1, outbox[0].code);
  });

  it("double initiation while pending is a state error — one ceremony at a time fleet-wide", async () => {
    const { ports } = fixture();
    const machine = new CeremonyMachine(ports);
    await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
    await expect(machine.initiate({ recipients: RECIPIENTS, threshold: 2 })).rejects.toThrow(CeremonyStateError);
  });

  it("abort pre-commit leaves zero committed state — total-loss mid-ceremony is harmless by design", async () => {
    const { ports, pgRows, volatile } = fixture();
    const machine = new CeremonyMachine(ports);
    await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
    await machine.ackVl1();
    await machine.abort();
    expect(pgRows.some((r) => r._kind === "anchor")).toBe(false);
    expect(volatile.size).toBe(0);
    // after abort a fresh ceremony can initiate — abort-harmless means
    // restartable, never wedged.
    await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
  });

  it("the anchor is the root wrapped WITH THE PASSPHRASE — right passphrase opens, wrong integrity-fails", async () => {
    const { ports, pgRows, outbox } = fixture();
    const machine = new CeremonyMachine(ports);
    const passphrase = await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
    await machine.ackVl1();
    await machine.confirmVl2(1, outbox[0].code);
    await machine.confirmVl2(2, outbox[1].code);
    const anchor = pgRows.find((r) => r._kind === "anchor") as { wrapped_root: string };
    expect(typeof anchor.wrapped_root).toBe("string");
    // passphrase verification is intrinsic AEAD — the machine exposes the
    // unwrap check, never a hash/verifier comparison.
    expect(await machine.verifyPassphrase(passphrase, anchor.wrapped_root)).toBe(true);
    expect(await machine.verifyPassphrase("wrong-passphrase", anchor.wrapped_root)).toBe(false);
  });

  it("threshold 2 means exactly 2 — a third confirmation post-commit is a state error, not a no-op", async () => {
    const { ports, outbox } = fixture();
    const machine = new CeremonyMachine(ports);
    await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
    await machine.ackVl1();
    await machine.confirmVl2(1, outbox[0].code);
    await machine.confirmVl2(2, outbox[1].code);
    await expect(machine.confirmVl2(3, outbox[2].code)).rejects.toThrow(CeremonyStateError);
  });
});

describe("M8 — restart-safe pending state + dashboard observation (multi-day VL2 window)", () => {
  it("a KMS restart mid-ceremony does NOT kill the VL2 window — the machine reconstructs from the volatile pending", async () => {
    const { ports, outbox, pgRows } = fixture();
    const first = new CeremonyMachine(ports);
    await first.initiate({ recipients: RECIPIENTS, threshold: 2 });
    await first.ackVl1();
    await first.confirmVl2(1, outbox[0].code);
    // the service restarts here — RAM is gone, Redis (the volatile store) is not.
    const restarted = new CeremonyMachine(ports);
    // the reconstruction carries the phase: a re-ack is an idempotent no-op,
    // never an error — the capture survives restarts exactly like the proofs.
    const reAck = await restarted.ackVl1();
    expect(reAck.committed).toBe(false);
    // the confirmation already given is still counted — the second one commits.
    await restarted.confirmVl2(2, outbox[1].code);
    expect(pgRows.some((r) => r._kind === "anchor")).toBe(true);
  });

  it("re-initiation is rejected while a volatile pending exists — even after a restart (never a silent redo)", async () => {
    const { ports } = fixture();
    const first = new CeremonyMachine(ports);
    await first.initiate({ recipients: RECIPIENTS, threshold: 2 });
    const restarted = new CeremonyMachine(ports);
    await expect(restarted.initiate({ recipients: RECIPIENTS, threshold: 2 })).rejects.toThrow(CeremonyStateError);
  });

  it("observe() exposes the dashboard metadata — never the passphrase, never a code", async () => {
    const { ports, outbox } = fixture();
    const machine = new CeremonyMachine(ports);
    const passphrase = await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
    const before = await machine.observe();
    expect(before).not.toBeNull();
    expect(before?.phase).toBe("initiated");
    expect(before?.recipients).toHaveLength(3);
    expect(before?.recipients.every((r) => !r.confirmed)).toBe(true);
    expect(extJsonStringify(before)).not.toContain(passphrase);
    for (const mail of outbox) {
      expect(extJsonStringify(before)).not.toContain(mail.code);
    }
    await machine.ackVl1();
    await machine.confirmVl2(1, outbox[0].code);
    const mid = await machine.observe();
    expect(mid?.phase).toBe("vl1_acked");
    expect(mid?.recipients.find((r) => r.share_index === 1)?.confirmed).toBe(true);
    expect(mid?.recipients.find((r) => r.share_index === 2)?.confirmed).toBe(false);
    // post-commit the pending observation is gone — the ceremony is no longer pending.
    await machine.confirmVl2(2, outbox[1].code);
    expect(await machine.observe()).toBeNull();
  });

  it("every ledger row of one ceremony carries the same ceremony_id — the commit marker row included", async () => {
    const { ports, pgRows, outbox } = fixture();
    const machine = new CeremonyMachine(ports);
    await machine.initiate({ recipients: RECIPIENTS, threshold: 2 });
    await machine.ackVl1();
    await machine.confirmVl2(1, outbox[0].code);
    await machine.confirmVl2(2, outbox[1].code);
    const ids = new Set(
      pgRows
        .filter((r) => typeof r.ceremony_id === "string")
        .map((r) => r.ceremony_id as string),
    );
    expect(ids.size).toBe(1);
    expect(pgRows.some((r) => r.kind === "ceremony_committed" && typeof r.ceremony_id === "string")).toBe(true);
  });

  it("abort after a restart still scrubs the volatile pending — the redo path stays open", async () => {
    const { ports } = fixture();
    const first = new CeremonyMachine(ports);
    await first.initiate({ recipients: RECIPIENTS, threshold: 2 });
    const restarted = new CeremonyMachine(ports);
    await restarted.abort();
    // after the abort the machine can initiate again — abort-harmless means restartable.
    await restarted.initiate({ recipients: RECIPIENTS, threshold: 2 });
  });
});
