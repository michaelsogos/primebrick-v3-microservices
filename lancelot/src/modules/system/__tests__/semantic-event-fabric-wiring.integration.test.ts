/**
 * Semantic event fabric wiring — live-stack integration proof (ARCH lane).
 *
 * End-user result under test: a business event emitted through the governed
 * `makeDomainEventEmitter` primitive is durably captured by the ENTITY_EVENTS
 * JetStream stream, travels the wire ONLY as a sealed fabric envelope, and is
 * delivered to a governed consumer decrypted, intact and honestly enveloped
 * (schema:3). Negative proofs: undeclared subjects and malformed payloads are
 * rejected before publish — no message ever reaches the stream.
 *
 * Isolation contract: the probe subject `events.api.arch_wiring_probe.on.fired`
 * is a spec fixture. Live census (2026-12-12): zero triggers bound on
 * `events.api.*` and no `events.>` wildcards exist in job.job_triggers, so the
 * probe can never fire a production trigger. The probe entity/table are
 * deliberately fictitious so no future wildcard can collide either.
 *
 * This is an integration spec: it REQUIRES the live dev stack (NATS +
 * Postgres + provisioned secret vault) and fails loudly without it — same
 * class as `user-locked-seeds.integration.test.ts`.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  NatsClient,
  makeDomainEventEmitter,
  MessageKeyProvider,
  setMessageKeyProvider,
  SecretVaultReader,
  MESSAGE_KEY_MATERIAL_REF,
  ENTITY_EVENTS_STREAM,
  type SqlPoolPort,
} from "@primebrick/sdk";

const PROBE_SUBJECT = "events.api.arch_wiring_probe.on.fired" as const;
const PROBE_DURABLE = "arch-wiring-probe-spec";
const PROBE_ACTOR = "system:arch-wiring-probe";

const PROBE_PAYLOAD = z.object({
  probe: z.object({
    marker: z.string().min(1).meta({ description: "Unique roundtrip marker asserted on the consume side." }),
    observed_at: z.iso.datetime().meta({ description: "RFC 3339 probe observation timestamp." }),
  }).meta({ description: "Wiring probe facts — spec fixture content, never business data." }),
});

const PROBE_EVENT_SOURCES = {
  [PROBE_SUBJECT]: {
    schema: PROBE_PAYLOAD,
    payload_schema: z.toJSONSchema(PROBE_PAYLOAD),
    label_key: "app.events.arch_wiring_probe.label",
    description_key: "app.events.arch_wiring_probe.desc",
    entity: { entity: "arch_wiring_probe", table: "arch_wiring_probes" },
  },
} as const;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let subscription: { close(): Promise<void> } | null = null;

function validProbeInput(uuid: string, marker: string) {
  return {
    actor: PROBE_ACTOR,
    entity: { uuid },
    payload: {
      probe: { marker, observed_at: new Date().toISOString() },
    },
  };
}

describe("semantic event fabric wiring — live stack proof", () => {
  beforeAll(async () => {
    // Governed fabric key wiring — the SAME read path production services use
    // (BE: src/modules/secrets/secret-vault.ts wireFabricKeyProvider): direct
    // PG read of system.secret_vault_generations, never a NATS roundtrip.
    // standards-exempt: raw Pool — integration-spec harness reading vault
    // material through the SDK reader port, same seam class as the vault itself
    const reader = new SecretVaultReader({ pool: pool as unknown as SqlPoolPort, schema: "system" });
    const provider = new MessageKeyProvider(() => reader.readGenerations(MESSAGE_KEY_MATERIAL_REF));
    await provider.refresh();
    if (!provider.ready()) {
      throw new Error("fabric key material unavailable — the live vault is not provisioned; run the dev stack first");
    }
    setMessageKeyProvider(provider);
    await NatsClient.getConnection("nats://127.0.0.1:4222");
  }, 20_000);

  afterAll(async () => {
    if (subscription) await subscription.close();
    try {
      const jsm = await NatsClient.getJetStreamManager();
      await jsm.consumers.delete(ENTITY_EVENTS_STREAM, PROBE_DURABLE);
    } catch {
      // consumer may not exist if the positive test never ran — harmless
    }
    await pool.end();
  });

  it("emits through the primitive onto ENTITY_EVENTS — sealed on the wire, decrypted and honestly enveloped on consume", async () => {
    const emitter = makeDomainEventEmitter({ serviceCode: "api", events: PROBE_EVENT_SOURCES });

    let resolveReceived: (payload: unknown) => void = () => {};
    const receivedPromise = new Promise<unknown>((resolve) => {
      resolveReceived = resolve;
    });
    // JetStream is a retention log, not a queue: a freshly recreated durable
    // replays probe messages from previous spec runs that are still inside
    // the retention window. Only the emission carrying THIS run's marker
    // settles the assertion — replayed history is acked and skipped.
    let currentMarker = "";
    subscription = await NatsClient.jetstreamSubscribe({
      stream: ENTITY_EVENTS_STREAM,
      durable: PROBE_DURABLE,
      filterSubject: PROBE_SUBJECT,
      handler: async (payload) => {
        const probe = (payload as { probe?: { marker?: string } }).probe;
        if (probe?.marker === currentMarker) resolveReceived(payload);
      },
    });

    const uuid = randomUUID();
    const marker = `probe-${randomUUID()}`;
    currentMarker = marker;
    await emitter.emit(PROBE_SUBJECT, validProbeInput(uuid, marker));

    const received = (await Promise.race([
      receivedPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("probe message never delivered to the governed consumer within 8s")), 8_000)),
    ])) as Record<string, unknown>;

    // Envelope honesty — schema:3 complete, identity from governed input.
    // NOTE: integer wire fields materialize as native bigint consumer-side —
    // documented ext-json contract (`ext-json.ts`: ALL integers parse to
    // bigint, floats stay number, no number|bigint ambiguity).
    const event = received.event as Record<string, unknown>;
    expect(event).toMatchObject({
      schema: BigInt(3),
      service: "api",
      subject: PROBE_SUBJECT,
      action: "fired",
      entity: "arch_wiring_probe",
      uuid,
      emitted_by: PROBE_ACTOR,
    });
    expect(typeof event.emitted_at).toBe("string");

    // Domain payload roundtrip — intact through seal + stream + decrypt.
    const probe = received.probe as { marker: string; observed_at: string };
    expect(probe.marker).toBe(marker);
    expect(typeof probe.observed_at).toBe("string");

    // Semantic events never carry lifecycle write state.
    expect(received).not.toHaveProperty("entity_diff");

    // Wire-bytes proof — the stream holds ONLY a sealed fabric envelope:
    // the plaintext marker must not be recoverable from the raw bytes.
    const jsm = await NatsClient.getJetStreamManager();
    const stored = await jsm.streams.getMessage(ENTITY_EVENTS_STREAM, { last_by_subj: PROBE_SUBJECT });
    if (!stored) throw new Error("probe message absent from ENTITY_EVENTS — stream capture wiring is broken");
    const wireText = new TextDecoder().decode(stored.data);
    expect(wireText).not.toContain(marker);
    expect(wireText).toContain('"gen"');
    expect(wireText).toContain('"data"');
  }, 20_000);

  it("rejects an undeclared subject before publish — nothing reaches the stream", async () => {
    const emitter = makeDomainEventEmitter({ serviceCode: "api", events: PROBE_EVENT_SOURCES });
    const undeclared = "events.api.arch_wiring_probe.on.never_declared";

    // Untyped/erased reference — the runtime enforcement seam for callers
    // whose compile-time typing was erased (dynamic dispatch, plain JS).
    const erasedEmit = emitter.emit as (subject: string, input: unknown) => Promise<unknown>;
    await expect(
      erasedEmit(undeclared, validProbeInput(randomUUID(), `probe-${randomUUID()}`)),
    ).rejects.toThrow(/unknown domain event subject/i);

    const jsm = await NatsClient.getJetStreamManager();
    const stored = await jsm.streams.getMessage(ENTITY_EVENTS_STREAM, { last_by_subj: undeclared });
    expect(stored).toBeNull();
  }, 15_000);

  it("rejects a malformed payload before publish — the stream stays untouched", async () => {
    const emitter = makeDomainEventEmitter({ serviceCode: "api", events: PROBE_EVENT_SOURCES });
    const jsm = await NatsClient.getJetStreamManager();
    const before = await jsm.streams.getMessage(ENTITY_EVENTS_STREAM, { last_by_subj: PROBE_SUBJECT });

    await expect(
      emitter.emit(PROBE_SUBJECT, {
        actor: PROBE_ACTOR,
        entity: { uuid: randomUUID() },
        payload: { probe: { marker: 42 } } as never,
      }),
    ).rejects.toThrow(/payload validation failed/i);

    const after = await jsm.streams.getMessage(ENTITY_EVENTS_STREAM, { last_by_subj: PROBE_SUBJECT });
    if (!before || !after) throw new Error("probe message absent from ENTITY_EVENTS — positive proof must run first");
    expect(after.seq).toBe(before.seq);
  }, 15_000);
});
