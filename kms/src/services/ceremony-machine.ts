/**
 * Anchor ceremony state machine — the human custody ritual made precise.
 *
 * Contract source: feature-field-security-fle.md piece 11 fork(a) ratificata:
 * - the master passphrase is generated once, Shamir-split K-of-N, distributed
 *   by email — each recipient gets their full share plus a SHORT separate
 *   confirmation code (random token, NOT the share: it can be pasted or
 *   dictated without ever exposing custody material).
 * - only the code FINGERPRINT lives in PG — never the code, never the share.
 * - VL1 (operator engagement ack) precedes VL2 (delivery proofs); K VL2
 *   confirmations are the commit threshold.
 * - commit ordering invariant: anchor-before-distribution — the anchor row
 *   is written BEFORE the committed event publishes.
 * - the anchor is the root key wrapped WITH THE PASSPHRASE in PG (piece 1:
 *   keys die exactly when the data dies). Verification is intrinsic AEAD —
 *   no hash/verifier of the passphrase is stored anywhere.
 * - abort-harmless pre-commit: pending state is volatile; losing it means
 *   the ceremony is redone, zero damage — nothing was committed.
 * - post-commit the passphrase is FORGOTTEN by the system — scrubbed from
 *   the volatile store; it exists only in the recipients' custody.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { shamirSplit } from "./shamir.js";

/** Illegal state transition — the ceremony flow is guided, never freeform. */
export class CeremonyStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CeremonyStateError";
  }
}

/** Wrong confirmation code presented — distinct from state errors: the
 *  ceremony is fine, the proof is not. Failed attempts never burn the code. */
export class CeremonyCodeMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CeremonyCodeMismatchError";
  }
}

export interface CeremonyPorts {
  /** Append-only PG metadata ledger — fingerprints/progress rows, NEVER
   *  share or code cleartext. */
  pgInsert(row: Record<string, unknown>): Promise<void>;
  volatileSet(key: string, value: string): Promise<void>;
  volatileGet(key: string): Promise<string | null>;
  volatileDelete(key: string): Promise<void>;
  /** The distribution channel — each recipient receives their full share
   *  plus their short confirmation code. */
  sendShareEmail(to: string, share: string, code: string): Promise<void>;
  publishEvent(subject: string): Promise<void>;
  /** The current mesh root — the ceremony wraps THIS into the anchor. */
  rootMaterial(): Buffer;
  /** Atomic anchor write — root wrapped with the passphrase, in PG. */
  writeAnchor(row: Record<string, unknown>): Promise<void>;
}

type MachineState = "idle" | "initiated" | "vl1_acked" | "committed";

const VOLATILE_KEY = "kms:ceremony:pending";

/** Self-describing anchor envelope: the scrypt salt travels inside the blob
 *  so verification needs nothing beyond passphrase + blob. */
const ANCHOR_SEAL_VERSION = "anchorseal:v1";

const fingerprint = (code: string): string => createHash("sha256").update(code, "utf8").digest("hex");

const sealWithPassphrase = (passphrase: string, plaintext: Buffer): string => {
  const salt = randomBytes(16);
  const key = scryptSync(passphrase, salt, 32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return `${ANCHOR_SEAL_VERSION}:${salt.toString("base64url")}:${iv.toString("base64url")}:${body.toString("base64url")}`;
};

/** Intrinsic AEAD verification — a wrong passphrase integrity-fails the
 *  GCM tag. No verifier/hash of the passphrase exists anywhere. */
const openWithPassphrase = (passphrase: string, blob: string): Buffer | null => {
  const parts = blob.split(":");
  if (parts.length !== 5 || `${parts[0]}:${parts[1]}` !== ANCHOR_SEAL_VERSION) return null;
  const [, , saltB64, ivB64, bodyB64] = parts;
  const salt = Buffer.from(saltB64, "base64url");
  const iv = Buffer.from(ivB64, "base64url");
  const raw = Buffer.from(bodyB64, "base64url");
  if (raw.length < 17) return null;
  const key = scryptSync(passphrase, salt, 32);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]);
  } catch {
    return null;
  }
};

export class CeremonyMachine {
  private readonly ports: CeremonyPorts;
  private state: MachineState = "idle";
  private confirmedShares = new Set<number>();

  constructor(ports: CeremonyPorts) {
    this.ports = ports;
  }

  /** Initiate the ceremony: mint the passphrase, Shamir-split it, email each
   *  recipient share+code, persist ONLY fingerprints/metadata. Returns the
   *  passphrase exactly once — the VL1 surface displays it; the system then
   *  holds it only in the volatile pending store until commit scrubs it. */
  async initiate(options: { recipients: string[]; threshold: number }): Promise<string> {
    if (this.state !== "idle") {
      throw new CeremonyStateError("a ceremony is already pending or committed — one at a time, fleet-wide");
    }
    const { recipients, threshold } = options;
    const passphrase = randomBytes(24).toString("base64url");
    const shares = shamirSplit(Buffer.from(passphrase, "utf8"), {
      threshold,
      shares: recipients.length,
    });

    const pending: { index: number; recipient: string; fingerprint: string }[] = [];
    for (const [i, recipient] of recipients.entries()) {
      const share = shares[i];
      // share wire encoding: index byte prepended to the data — self-describing,
      // the recipient never needs to know their position.
      const shareEncoded = Buffer.concat([Buffer.from([share.index]), share.data]).toString("base64url");
      const code = randomBytes(4).toString("hex"); // short — dictatable, never custody material
      const fp = fingerprint(code);
      pending.push({ index: share.index, recipient, fingerprint: fp });
      // PG ledger: fingerprints and metadata ONLY — shares/codes never persist.
      await this.ports.pgInsert({
        kind: "ceremony_recipient",
        share_index: share.index,
        recipient,
        code_fingerprint: fp,
      });
      await this.ports.sendShareEmail(recipient, shareEncoded, code);
    }

    // pending state is volatile — abort-harmless by design. The passphrase
    // lives here ONLY until commit scrubs it; loss pre-commit means redo.
    await this.ports.volatileSet(
      VOLATILE_KEY,
      JSON.stringify({ passphrase, recipients: pending, threshold }),
    );
    this.state = "initiated";
    return passphrase;
  }

  /** VL1 — operator engagement acknowledgment (copy-button-forced capture). */
  async ackVl1(): Promise<void> {
    if (this.state !== "initiated") {
      throw new CeremonyStateError("VL1 ack is only valid while a ceremony awaits engagement");
    }
    this.state = "vl1_acked";
  }

  /** VL2 — delivery proof: the recipient pastes/dictates their confirmation
   *  code. Verified against the stored fingerprint — the cleartext code is
   *  never in the system to compare against. K confirmations commit. */
  async confirmVl2(shareIndex: number, code: string): Promise<void> {
    if (this.state === "committed") {
      throw new CeremonyStateError("the ceremony already committed — further confirmations are meaningless");
    }
    if (this.state !== "vl1_acked") {
      throw new CeremonyStateError("VL2 proofs are only valid after the VL1 engagement ack — the flow is guided");
    }
    const pendingRaw = await this.ports.volatileGet(VOLATILE_KEY);
    if (pendingRaw === null) {
      throw new CeremonyStateError("pending ceremony state lost — abort and restart (abort-harmless by design)");
    }
    const pending = JSON.parse(pendingRaw) as {
      passphrase: string;
      recipients: { index: number; recipient: string; fingerprint: string }[];
      threshold: number;
    };
    const recipient = pending.recipients.find((r) => r.index === shareIndex);
    if (!recipient) {
      throw new CeremonyCodeMismatchError(`no share with index ${shareIndex} in this ceremony`);
    }
    const presented = Buffer.from(fingerprint(code), "utf8");
    const expected = Buffer.from(recipient.fingerprint, "utf8");
    if (!timingSafeEqual(presented, expected)) {
      throw new CeremonyCodeMismatchError("confirmation code does not match the fingerprint on record");
    }
    if (!this.confirmedShares.has(shareIndex)) {
      this.confirmedShares.add(shareIndex);
      await this.ports.pgInsert({ kind: "ceremony_vl2_confirmation", share_index: shareIndex });
    }
    // K confirmations = commit threshold (piece 11 ratified arithmetic)
    if (this.confirmedShares.size >= pending.threshold) {
      await this.commit(pending.passphrase);
    }
  }

  /** Commit — ordering invariant: anchor BEFORE distribution. */
  private async commit(passphrase: string): Promise<void> {
    const root = this.ports.rootMaterial();
    const wrapped = sealWithPassphrase(passphrase, root);
    await this.ports.writeAnchor({ generation: 1, wrapped_root: wrapped });
    // scrub first-degree custody material: the system forgets the passphrase
    // forever — it now lives only in the recipients' Shamir custody.
    await this.ports.volatileDelete(VOLATILE_KEY);
    // distribution happens strictly after the anchor exists.
    await this.ports.publishEvent("kms.anchor_committed");
    this.state = "committed";
  }

  /** Abort — harmless pre-commit: zero committed state, volatile scrubbed,
   *  the ceremony can restart cleanly. */
  async abort(): Promise<void> {
    if (this.state === "committed") {
      throw new CeremonyStateError("a committed ceremony cannot be aborted — the anchor exists");
    }
    await this.ports.volatileDelete(VOLATILE_KEY);
    this.confirmedShares.clear();
    this.state = "idle";
  }

  /** Verify a passphrase against an anchor blob — intrinsic AEAD: correct
   *  passphrase opens, wrong one integrity-fails. Never a hash comparison. */
  async verifyPassphrase(passphrase: string, wrappedRoot: string): Promise<boolean> {
    const opened = openWithPassphrase(passphrase, wrappedRoot);
    return opened !== null && opened.length === 32;
  }
}
