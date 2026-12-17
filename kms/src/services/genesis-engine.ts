/**
 * Auto-genesis engine — one-time root birth, race-safe, never self-shredding.
 *
 * Contract source: feature-field-security-fle.md piece 1 + piece 11 F11.3:
 * - the root is generated ONE TIME in the life of the platform. Regenerating
 *   over existing state would be self-shredding: every wrapped key in every
 *   crypto_keys table would become unopenable. A boot that finds existing
 *   mesh state ADOPTS it, never mints afresh.
 * - multi-replica race safety via Redis SET NX atomic: concurrent first-boots
 *   resolve to exactly one winner; losers adopt the winner's root.
 * - the mesh rendezvous carries the root material inside the trusted
 *   substrate (Redis + service RAM copies); fleet notifications ride events
 *   that NEVER carry key material on the wire (piece 1 doctrine).
 * - auto-genesis NEVER writes the anchor: no passphrase exists yet. The
 *   pre-anchor window is fail-closed and vacuously durable — ciphertext
 *   cannot exist because writes are gated.
 */

import { randomBytes } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

export const MESH_ROOT_KEY = "kms:mesh:root";

/** Ports the engine consumes — Redis rendezvous, PG anchor probe, fleet
 *  event bus. Injected so the engine is testable without infrastructure. */
export interface GenesisPorts {
  redisGet(key: string): Promise<string | null>;
  /** Atomic set-if-absent — true when this caller won the race. */
  redisSetNx(key: string, value: string): Promise<boolean>;
  redisSet(key: string, value: string): Promise<void>;
  anchorExists(): Promise<boolean>;
  /** Publish a fleet notification — the payload is an event subject,
   *  NEVER key material (piece 1: rotation/genesis events are pull-triggers). */
  meshPublish(payload: string): Promise<void>;
}

export interface GenesisOutcome {
  action: "generated" | "adopted";
  generation: number;
  rootMaterial: Buffer;
  anchorSealed: boolean;
}

/** Mesh rendezvous payload — generation + root inside the trusted substrate. */
interface MeshPayload {
  generation: number;
  root_material_b64: string;
}

const encodeMesh = (payload: MeshPayload): string => extJsonStringify(payload);

const decodeMesh = (raw: string): MeshPayload => {
  const parsed = extJsonParse<MeshPayload>(raw);
  // ext-json decodes every integer as bigint (bigint-safe by construction) —
  // normalize before the safe-integer validation or the adoption of any
  // existing mesh state integrity-fails falsely.
  const generation = typeof parsed.generation === "bigint" ? Number(parsed.generation) : parsed.generation;
  if (!Number.isSafeInteger(generation) || generation < 1) {
    throw new Error("mesh rendezvous corrupt: generation is not a positive integer");
  }
  const root = Buffer.from(parsed.root_material_b64 ?? "", "base64");
  if (root.length !== 32) {
    throw new Error("mesh rendezvous corrupt: root material is not 32 bytes");
  }
  return { generation, root_material_b64: parsed.root_material_b64 };
};

const adopt = async (ports: GenesisPorts, raw: string): Promise<GenesisOutcome> => {
  const mesh = decodeMesh(raw);
  return {
    action: "adopted",
    generation: mesh.generation,
    rootMaterial: Buffer.from(mesh.root_material_b64, "base64"),
    anchorSealed: await ports.anchorExists(),
  };
};

/**
 * Genesis resolution — idempotent by construction:
 * 1. mesh populated → adopt, never regenerate (self-shredding impossible);
 * 2. mesh empty → mint 32B of entropy, claim the rendezvous with SET NX;
 * 3. race lost → adopt the winner's root — one root fleet-wide, always.
 */
export async function runGenesis(ports: GenesisPorts): Promise<GenesisOutcome> {
  const existing = await ports.redisGet(MESH_ROOT_KEY);
  if (existing !== null) {
    return adopt(ports, existing);
  }

  const rootMaterial = randomBytes(32);
  const payload = encodeMesh({ generation: 1, root_material_b64: rootMaterial.toString("base64") });
  const won = await ports.redisSetNx(MESH_ROOT_KEY, payload);
  if (!won) {
    // lost the race — the winner's payload is the truth; adopt read-only.
    const winnerRaw = await ports.redisGet(MESH_ROOT_KEY);
    if (winnerRaw === null) {
      throw new Error("mesh rendezvous incoherent: SET NX lost but key absent — Redis misbehaving");
    }
    return adopt(ports, winnerRaw);
  }

  // genesis won — notify the fleet as a pull-trigger. The notification
  // carries the subject ONLY: key material never rides the wire.
  await ports.meshPublish("kms.mesh.genesis");
  return {
    action: "generated",
    generation: 1,
    rootMaterial,
    anchorSealed: await ports.anchorExists(),
  };
}
