/**
 * source-resealer — TOC-5b periodic reseal of the arm-time-frozen payload
 * sources (D2 = (ii) cryptographic copy, ratified 2026-12-09). End-user
 * contract under test:
 *
 *   rotation weathering
 *     → a source message sealed under a RETIRED-SOON generation is re-sealed
 *       under the current generation BEFORE the old key is destroyed — the
 *       fire keeps decrypting forever, no matter how long the trigger lives
 *   byte-identity (the (ii) primitive)
 *     → the plaintext inside the rewrapped envelope is BYTE-IDENTICAL to the
 *       original — decrypt→re-encrypt of the raw string, never a parse and
 *       re-serialize of the business payload (KMS ReEncrypt semantics)
 *   fork B invisibility
 *     → the resealer republishes ONLY the source subject, rollup-compacted,
 *       transport headers preserved — it never touches a declaration, so the
 *       schedule timing/anchor never moves because of maintenance
 *   containment
 *     → a tampered or undecryptable source is skipped and reported, the pass
 *       never dies; a current-generation source is never rewritten
 */
import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDecipheriv } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const PART_A = "pb-mkroot-v1:8f3c2a91e47b4d06f1a593c7d28b4e05a6c1f902d7b3485e96a0c3d51f2e7b89";

const h = vi.hoisted(() => ({
  fetchBatches: [] as unknown[][],
  publishes: [] as { subject: string; payload: Uint8Array; headers: Record<string, string> }[],
  reset() {
    this.fetchBatches = [];
    this.publishes = [];
  },
}));

vi.mock("@primebrick/sdk", async (importOriginal) => {
  const real = await importOriginal<typeof import("@primebrick/sdk")>();
  return {
    ...real,
    NatsClient: {
      getJetStream: () => ({
        consumers: {
          get: async () => ({
            fetch: async () => {
              const batch = h.fetchBatches.shift() ?? [];
              return (async function* () {
                for (const m of batch) yield m;
              })();
            },
          }),
        },
        publish: async (subject: string, payload: Uint8Array, opts?: { headers?: Record<string, string> }) => {
          h.publishes.push({ subject, payload, headers: opts?.headers ?? {} });
          return { seq: BigInt(1) };
        },
      }),
    },
    logger: { done: () => {}, warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
  };
});

const sdk = await import("@primebrick/sdk");
const { deriveMessageKey, MessageKeyProvider, sealEnvelope, openEnvelope, rewrapEnvelope } = sdk as never as {
  deriveMessageKey: (a: string, b: string, g: number) => Buffer;
  MessageKeyProvider: new (
    reader: () => Promise<{ generation: number; generations: Record<string, string> } | null>,
  ) => import("@primebrick/sdk").MessageKeyProvider;
  sealEnvelope: (key: Buffer, gen: number, payload: unknown, headers: Record<string, string>) => string;
  openEnvelope: (env: unknown, resolver: (g: number) => Buffer | null) => { payload: unknown; headers: Record<string, string> };
  rewrapEnvelope: (env: unknown, resolver: (g: number) => Buffer | null, newKey: Buffer, newGen: number) => string;
};
const resealer = await import("../services/source-resealer.js");

const PART_B = "testpartb-resealer";
const key = (g: number) => deriveMessageKey(PART_A, PART_B, g);

/** decipher an envelope manually — the byte-identity proof needs the raw
 *  plaintext STRING, before any ext-json parsing can normalize it. */
function decipherPlaintextString(wire: string, k: Buffer): string {
  const env = extJsonParse(wire) as { iv: string; data: string };
  const sealed = Buffer.from(env.data, "base64url");
  const ct = sealed.subarray(0, sealed.length - 16);
  const tag = sealed.subarray(sealed.length - 16);
  const d = createDecipheriv("aes-256-gcm", k, Buffer.from(env.iv, "base64url"));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
}

function fakeMsg(subject: string, wireText: string, headers: Record<string, string> = {}) {
  return {
    subject,
    data: new TextEncoder().encode(wireText),
    headers: { get: (k: string) => headers[k] ?? "", keys: () => Object.keys(headers)[Symbol.iterator]() },
  };
}

let provider: InstanceType<typeof MessageKeyProvider>;
beforeEach(async () => {
  h.reset();
  provider = new MessageKeyProvider(async () => ({
    generation: 2,
    generations: { "1": PART_B, "2": PART_B },
  }));
  await provider.refresh();
});

describe("rewrapEnvelope — the cryptographic-copy primitive", () => {
  it("rewraps under the current generation with BYTE-IDENTICAL plaintext", async () => {
    const original = sealEnvelope(key(1), 1, { probe: "5b", deep: { list: [1, 2, 3] } }, { "x-user-id": "u-1" });
    const wire = rewrapEnvelope(extJsonParse(original), (g) => key(g), key(2), 2);
    const gen = Number((extJsonParse(wire) as { gen: number }).gen);
    expect(gen).toBe(2);
    // byte-identity: the deciphered plaintext STRINGS match exactly — no
    // parse/re-serialize round-trip can have normalized anything.
    expect(decipherPlaintextString(wire, key(2))).toBe(decipherPlaintextString(original, key(1)));
    // and it opens semantically under gen 2 alone
    const opened = openEnvelope(extJsonParse(wire), (g) => (g === 2 ? key(2) : null));
    expect(opened.payload).toEqual({ probe: "5b", deep: { list: [1n, 2n, 3n] } });
    expect(opened.headers["x-user-id"]).toBe("u-1");
  });
});

describe("resealPayloadSources — the periodic pass", () => {
  it("re-seals a stale-generation source on its own subject, rollup-compacted, transport headers preserved", async () => {
    const wire = sealEnvelope(key(1), 1, { amount: 5 }, { "x-user-id": "u-9" });
    h.fetchBatches.push([fakeMsg("jobs.payload.chancellor.abc", wire, { "user-agent": "test/1" })]);
    const report = await resealer.resealPayloadSources({ keyProvider: provider });
    expect(report.resealed.sort()).toEqual(["jobs.payload.chancellor.abc"]);
    const pub = h.publishes.find((p) => p.subject === "jobs.payload.chancellor.abc");
    expect(pub).toBeTruthy();
    // the nats.js v3 client refuses plain-object headers at publish time
    // (hdrs.encode is not a function — verified live 2026-12-09): the
    // resealed republication MUST carry a real factory-built MsgHdrs.
    const hdrs = pub!.headers as { get?: unknown; encode?: unknown };
    expect(typeof hdrs.get, "headers must be a factory-built MsgHdrs, not a plain object").toBe("function");
    expect(typeof hdrs.encode).toBe("function");
    expect((pub!.headers as unknown as { get(k: string): string }).get("Nats-Rollup")).toBe("sub");
    expect((pub!.headers as unknown as { get(k: string): string }).get("user-agent")).toBe("test/1");
    const opened = openEnvelope(extJsonParse(new TextDecoder().decode(pub!.payload)), (g) => key(g));
    expect(opened.payload).toEqual({ amount: 5n });
    expect(opened.headers["x-user-id"]).toBe("u-9");
  });

  it("never rewrites a current-generation source", async () => {
    const wire = sealEnvelope(key(2), 2, { fresh: true }, {});
    h.fetchBatches.push([fakeMsg("jobs.payload.chancellor.cur", wire)]);
    const report = await resealer.resealPayloadSources({ keyProvider: provider });
    expect(report.resealed).toEqual([]);
    expect(report.already_current).toEqual(["jobs.payload.chancellor.cur"]);
    expect(h.publishes).toHaveLength(0);
  });

  it("contains a tampered ciphertext as a per-subject error — the pass survives", async () => {
    const good = sealEnvelope(key(1), 1, { ok: 1 }, {});
    const tamperedEnv = extJsonParse(sealEnvelope(key(1), 1, { bad: 1 }, {})) as { data: string };
    tamperedEnv.data = tamperedEnv.data.slice(0, -4) + "AAAA";
    const tampered = extJsonStringify(tamperedEnv);
    h.fetchBatches.push([fakeMsg("jobs.payload.chancellor.good", wire2wire(good)), fakeMsg("jobs.payload.chancellor.bad", tampered)]);
    const report = await resealer.resealPayloadSources({ keyProvider: provider });
    expect(report.resealed).toEqual(["jobs.payload.chancellor.good"]);
    expect(report.errors).toHaveLength(1);
    expect(String(report.errors[0].error)).not.toContain("bad: 1"); // never leak payload into errors
  });

  it("skips non-envelope plaintext with an error, never crashes", async () => {
    h.fetchBatches.push([fakeMsg("jobs.payload.chancellor.plain", '{"not":"sealed"}')]);
    const report = await resealer.resealPayloadSources({ keyProvider: provider });
    expect(report.errors).toHaveLength(1);
    expect(report.resealed).toEqual([]);
  });

  function wire2wire(w: string): string {
    return w;
  }
});
