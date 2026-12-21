/**
 * unseal — the total-loss recovery path (feature-field-security-fle piece 11
 * roadmap item, now implemented per user directive 2026-12-21: "fai la
 * procedura di apertura della cassaforte come dovrebbe essere — che lo
 * abbiamo fatto fare se lo eludi").
 *
 * The custody arithmetic: total volatile loss (Redis rendezvous empty AND
 * every service RAM dead) leaves the anchor as the only copy of the root.
 * Custody shares reconstruct the passphrase (information-theoretic — fewer
 * than K yield nothing), the passphrase opens the anchor (intrinsic AEAD —
 * a wrong passphrase fails the GCM tag, no verifier exists anywhere), the
 * window is republished to the rendezvous. Root material never persists
 * anywhere new in this path: the rendezvous IS its designed home.
 *
 * NEVER a regeneration path: re-genesis over existing ciphertext is
 * self-shredding (every wrapped DEK dies). This module only ever moves the
 * EXISTING root from its disaster-recovery copy back to its volatile home.
 */
import { encodeMeshWindow } from "@primebrick/sdk";
import { openAnchorWithPassphrase } from "./anchor-seal.js";
import { shamirReconstruct } from "./shamir.js";

export interface UnsealPorts {
  pgQuery(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  redisSet(key: string, value: string): Promise<void>;
  meshPublish(subject: string): Promise<void>;
}

export class UnsealError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsealError";
  }
}

/** Decode the wire share format — [index byte][data], base64url — exactly
 *  as the ceremony email carries it (self-describing, position-free). */
export function decodeWireShare(encoded: string): { index: number; data: Buffer } {
  const raw = Buffer.from(encoded.trim(), "base64url");
  if (raw.length < 3) throw new UnsealError("share malformed — too short");
  return { index: raw[0], data: raw.subarray(1) };
}

/** Passphrase resolution — either direct (operator captured it at ceremony
 *  initiation) or reconstructed from K wire shares. Never persisted, never
 *  logged — the value lives exactly as long as the caller's frame. */
export function resolvePassphrase(input: { passphrase?: string; shares?: string[] }): string {
  if (input.passphrase) return input.passphrase;
  if (!input.shares || input.shares.length < 2) {
    throw new UnsealError("custody input missing — passphrase or at least 2 shares required");
  }
  const reconstructed = shamirReconstruct(input.shares.map(decodeWireShare));
  return reconstructed.toString("utf8");
}

/** The opening of the vault: anchor rows → window → rendezvous. Fails
 *  closed and loud on a wrong passphrase (AEAD-intrinsic), on an empty
 *  anchor (never-ceremonied platform — genesis is the answer there, not
 *  unseal), never partially publishes. */
export async function unsealMesh(
  ports: UnsealPorts,
  input: { passphrase?: string; shares?: string[] },
): Promise<{ generations: number[] }> {
  const passphrase = resolvePassphrase(input);
  const res = await ports.pgQuery("SELECT generation, wrapped_root FROM galahad.root_anchor ORDER BY generation");
  if (res.rows.length === 0) {
    throw new UnsealError("no anchor rows — the platform never committed a custody ceremony; unseal is impossible by construction");
  }
  const window = new Map<number, Buffer>();
  const failed: number[] = [];
  for (const row of res.rows) {
    const generation = Number(row.generation);
    const opened = openAnchorWithPassphrase(passphrase, String(row.wrapped_root));
    if (opened === null) {
      failed.push(generation);
    } else {
      window.set(generation, opened);
    }
  }
  if (failed.length > 0) {
    throw new UnsealError(
      `passphrase fails AEAD verification on generation(s) ${failed.join(",")} — wrong custody material, or anchor corruption. Nothing was published.`,
    );
  }
  await ports.redisSet("kms:mesh:root", encodeMeshWindow(window));
  // pull-trigger — live consumers re-sync immediately; dead ones converge
  // at boot. Never key material on the bus (piece 1 doctrine).
  await ports.meshPublish("kms.mesh.restored");
  return { generations: [...window.keys()] };
}
