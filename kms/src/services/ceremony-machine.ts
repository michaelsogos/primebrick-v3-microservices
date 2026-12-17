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

import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";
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
  sendShareEmail(to: string, share: string, code: string, shareIndex: number): Promise<void>;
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

/** The volatile pending shape — the COMPLETE pending ceremony state. It
 *  lives in Redis (survives a KMS restart, dies with a Redis flush — the
 *  abort-harmless boundary): the ratified multi-day async VL2 window must
 *  not break when the service restarts mid-ceremony, so phase/confirmations
 *  persist here and the machine reconstructs lazily. The passphrase travels
 *  inside because commit needs it — scrubbed forever at commit/abort. */
export interface PendingCeremony {
  ceremony_id: string;
  passphrase: string;
  recipients: { index: number; recipient: string; fingerprint: string }[];
  threshold: number;
  phase: "initiated" | "vl1_acked";
  confirmed: number[];
  initiated_at: string;
}

/** The dashboard-safe pending projection — NEVER the passphrase, never a
 *  fingerprint-comparable oracle beyond what the operator legitimately sees
 *  (who was asked, who confirmed). */
export interface PendingCeremonyStatus {
  ceremony_id: string;
  phase: "initiated" | "vl1_acked";
  threshold: number;
  initiated_at: string;
  recipients: { share_index: number; recipient: string; confirmed: boolean }[];
}

export class CeremonyMachine {
  private readonly ports: CeremonyPorts;
  private state: MachineState = "idle";
  private confirmedShares = new Set<number>();

  constructor(ports: CeremonyPorts) {
    this.ports = ports;
  }

  /** Lazy restart-safe reconstruction: the volatile pending IS the pending
   *  ceremony — RAM is only a cache of it. A KMS restart mid-ceremony must
   *  not kill the ratified multi-day VL2 window. Legacy pendings (pre-M8
   *  shape) degrade honestly: missing phase = initiated, none confirmed. */
  private async syncFromVolatile(): Promise<PendingCeremony | null> {
    const raw = await this.ports.volatileGet(VOLATILE_KEY);
    if (raw === null) return null;
    const parsed = extJsonParse<Partial<PendingCeremony> &
      Pick<PendingCeremony, "passphrase" | "recipients" | "threshold">>(raw);
    // ext-json is bigint-safe by construction: EVERY integer decodes as
    // bigint. Share indexes/threshold are tiny machine numbers — normalize
    // explicitly at the parse boundary or every `===` downstream lies.
    const asNumber = (v: unknown): number => (typeof v === "bigint" ? Number(v) : (v as number));
    const recipients = (parsed.recipients ?? []).map((r) => ({
      index: asNumber((r as { index: unknown }).index),
      recipient: r.recipient,
      fingerprint: r.fingerprint,
    }));
    const pending: PendingCeremony = {
      ceremony_id: typeof parsed.ceremony_id === "string" ? parsed.ceremony_id : "",
      passphrase: parsed.passphrase,
      recipients,
      threshold: asNumber(parsed.threshold),
      phase: parsed.phase === "vl1_acked" ? "vl1_acked" : "initiated",
      confirmed: Array.isArray(parsed.confirmed) ? parsed.confirmed.map((c) => asNumber(c)) : [],
      initiated_at: typeof parsed.initiated_at === "string" ? parsed.initiated_at : "",
    };
    if (this.state === "idle") {
      this.state = pending.phase;
      this.confirmedShares = new Set(pending.confirmed);
    }
    return pending;
  }

  /** Persist the machine phase/progress back into the volatile pending —
   *  the single source of truth a restart reconstructs from. */
  private async persistProgress(pending: PendingCeremony): Promise<void> {
    pending.phase = this.state === "idle" ? pending.phase : (this.state as PendingCeremony["phase"]);
    pending.confirmed = [...this.confirmedShares];
    await this.ports.volatileSet(VOLATILE_KEY, extJsonStringify(pending));
  }

  /** Dashboard observation — the pending summary WITHOUT any custody
   *  material. Null when no ceremony is pending. */
  async observe(): Promise<PendingCeremonyStatus | null> {
    const pending = await this.syncFromVolatile();
    if (pending === null) return null;
    if (this.state === "committed") return null;
    return {
      ceremony_id: pending.ceremony_id,
      phase: pending.phase,
      threshold: pending.threshold,
      initiated_at: pending.initiated_at,
      recipients: pending.recipients.map((r) => ({
        share_index: r.index,
        recipient: r.recipient,
        confirmed: this.confirmedShares.has(r.index) || pending.confirmed.includes(r.index),
      })),
    };
  }

  /** Initiate the ceremony: mint the passphrase, Shamir-split it, email each
   *  recipient share+code, persist ONLY fingerprints/metadata. Returns the
   *  passphrase exactly once — the VL1 surface displays it; the system then
   *  holds it only in the volatile pending store until commit scrubs it. */
  async initiate(options: { recipients: string[]; threshold: number }): Promise<string> {
    // Restart-aware: a volatile pending IS a live ceremony even when RAM was
    // lost — re-initiation is never a silent redo, abort is the explicit path.
    const existing = await this.syncFromVolatile();
    if (this.state !== "idle" || existing !== null) {
      throw new CeremonyStateError("a ceremony is already pending or committed — one at a time, fleet-wide");
    }
    const { recipients, threshold } = options;
    const passphrase = randomBytes(24).toString("base64url");
    const ceremonyId = randomUUID();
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
        ceremony_id: ceremonyId,
        share_index: share.index,
        recipient,
        code_fingerprint: fp,
      });
      await this.ports.sendShareEmail(recipient, shareEncoded, code, share.index);
    }

    // pending state is volatile — abort-harmless by design. The passphrase
    // lives here ONLY until commit scrubs it; loss pre-commit means redo.
    const volatilePending: PendingCeremony = {
      ceremony_id: ceremonyId,
      passphrase,
      recipients: pending,
      threshold,
      phase: "initiated",
      confirmed: [],
      initiated_at: new Date().toISOString(),
    };
    await this.ports.volatileSet(VOLATILE_KEY, extJsonStringify(volatilePending));
    this.state = "initiated";
    return passphrase;
  }

  /** VL1 — operator engagement acknowledgment (copy-button-forced capture). */
  async ackVl1(): Promise<void> {
    const pending = await this.syncFromVolatile();
    if (this.state !== "initiated") {
      throw new CeremonyStateError("VL1 ack is only valid while a ceremony awaits engagement");
    }
    this.state = "vl1_acked";
    if (pending !== null) {
      await this.persistProgress(pending);
    }
  }

  /** VL2 — delivery proof: the recipient pastes/dictates their confirmation
   *  code. Verified against the stored fingerprint — the cleartext code is
   *  never in the system to compare against. K confirmations commit. */
  async confirmVl2(shareIndex: number, code: string): Promise<void> {
    if (this.state === "committed") {
      throw new CeremonyStateError("the ceremony already committed — further confirmations are meaningless");
    }
    const pending = await this.syncFromVolatile();
    if (this.state !== "vl1_acked") {
      throw new CeremonyStateError("VL2 proofs are only valid after the VL1 engagement ack — the flow is guided");
    }
    if (pending === null) {
      throw new CeremonyStateError("pending ceremony state lost — abort and restart (abort-harmless by design)");
    }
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
      await this.ports.pgInsert({
        kind: "ceremony_vl2_confirmation",
        ceremony_id: pending.ceremony_id,
        share_index: shareIndex,
      });
      await this.persistProgress(pending);
    }
    // K confirmations = commit threshold (piece 11 ratified arithmetic)
    if (this.confirmedShares.size >= pending.threshold) {
      await this.commit(pending.passphrase, pending.ceremony_id);
    }
  }

  /** Commit — ordering invariant: anchor BEFORE distribution. */
  private async commit(passphrase: string, ceremonyId: string): Promise<void> {
    const root = this.ports.rootMaterial();
    const wrapped = sealWithPassphrase(passphrase, root);
    await this.ports.writeAnchor({ generation: 1, wrapped_root: wrapped });
    // the commit marker row — the exact derivation source for the custody
    // dashboard's last-ceremony metadata (never ambiguous across redos).
    await this.ports.pgInsert({ kind: "ceremony_committed", ceremony_id: ceremonyId });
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
