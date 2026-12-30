/**
 * cert-issuance — the KMS certification key machinery (wave-3 module
 * certification, arch-module-certification.md §9.2).
 *
 * The certification signing key is NEVER STORED — not in the database, not
 * in files, not in the anchor. It is derived mathematically from the mesh
 * root at each use: a database-credential thief cannot forge certificates
 * nor registry rows, because the signing key simply does not exist anywhere
 * they can reach. The mesh root itself lives only in volatile memory and
 * the Redis rendezvous inside the trusted substrate — outside the declared
 * perimeter of this defense.
 *
 * Rotation note (honest v1 limitation, ledgered in the plan): derivations
 * bind to the CURRENT generation. Certificates are re-issued at every brick
 * boot, so rotation self-heals them; registry rows instead carry signatures
 * made under the generation active at write time — after a rotation they
 * must be re-signed (rotation-machine hook, out of wave-3 scope).
 */

import {
  deriveBrickCertSeed,
  deriveRegistrySignSeed,
  ed25519PublicFromSeed,
} from "@primebrick/sdk";
import { getKmsRuntime } from "./kms-runtime.js";

export interface DerivedKeys {
  certSeed: Uint8Array;
  certPublicRaw: Uint8Array;
  registrySeed: Uint8Array;
  registryPublicRaw: Uint8Array;
  meshGeneration: number;
}

/** Derive both signing keypairs from the current mesh root — in-memory only,
 *  never persisted. Throws fail-loud when the mesh is not booted or the
 *  current generation material is absent: a KMS without its mesh is no KMS. */
export async function deriveCertificationKeys(): Promise<DerivedKeys> {
  const { store } = getKmsRuntime();
  const generation = store.currentGeneration();
  if (generation === null) {
    throw new Error("mesh root unavailable — no current generation: certification impossible, failing loud");
  }
  const rootMaterial = store.rootFor(generation);
  if (rootMaterial === null) {
    throw new Error(`mesh root material absent for generation ${generation} — certification impossible, failing loud`);
  }
  const root = new Uint8Array(rootMaterial);
  const certSeed = await deriveBrickCertSeed(root);
  const registrySeed = await deriveRegistrySignSeed(root);
  return {
    certSeed,
    certPublicRaw: await ed25519PublicFromSeed(certSeed),
    registrySeed,
    registryPublicRaw: await ed25519PublicFromSeed(registrySeed),
    meshGeneration: generation,
  };
}
