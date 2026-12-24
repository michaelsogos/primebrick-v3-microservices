/**
 * Anchor ceremony state machine — the human custody ritual made precise.
 *
 * Contract source: feature-field-security-fle.md piece 11 fork(a) ratificata,
 * ordering RE-RATIFIED by the user 2026-12-20 (arch-vault-kms.md V5):
 * - the master passphrase is generated once, Shamir-split K-of-N, distributed
 *   by email — each recipient gets their full share plus a SHORT separate
 *   confirmation code (random token, NOT the share: it can be pasted or
 *   dictated without ever exposing custody material).
 * - only the code FINGERPRINT lives in PG — never the code, never the share.
 * - ORDER-AGNOSTIC ceremony: VL2 delivery proofs and the VL1 operator ack
 *   are valid in ANY order during the live ceremony — the passphrase copy
 *   is the LAST gesture by UX design (clipboard discipline: nothing
 *   overwrites it afterwards). The commit fires ONLY when BOTH conditions
 *   hold: K VL2 confirmations AND the VL1 ack — never at threshold alone.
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

import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";
import { shamirSplit } from "./shamir.js";
import { sealAnchorWithPassphrase, openAnchorWithPassphrase } from "./anchor-seal.js";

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
  /** The current mesh generation — the anchor row label. Optional only for
   *  backward compat with pre-M9 test wiring; production runtime wires it. */
  rootGeneration?(): number;
  /** Atomic anchor write — root wrapped with the passphrase, in PG. */
  writeAnchor(row: Record<string, unknown>): Promise<void>;
  /** Rotation commit — REQUIRED whenever a rotation ceremony can be
   *  initiated. The rotation commit sequence is physically different from
   *  genesis (feature-field-security-fle piece 10 + D9.1/D9.2): adopt the
   *  minted root into the mesh, rewrap EVERY in-window anchor generation
   *  with the new passphrase, enter the rotation state machine, propagate.
   *  The machine delegates wholesale because the ordering invariants are
   *  the rotation module's own arithmetic. MUST be idempotent — boot
   *  recovery re-drives it for a threshold-met pending rotation. */
  commitRotation?(input: {
    passphrase: string;
    ceremonyId: string;
    generation: number;
    rootMaterial: Buffer;
  }): Promise<void>;
}

// No "committed" rest state exists: the commit is the END of the ceremony
// lifecycle, not a phase of it — post-commit the machine returns to idle
// exactly like a post-restart reconstruction does (volatile scrubbed = no
// pending, ever). A persistent committed state wedges every subsequent
// ceremony in the same process lifetime — the wedge bug captured empirically
// by scripts/kms-ceremony-wedge.test.mjs (INIT-2 → 400 after retirement).
type MachineState = "idle" | "initiated" | "vl1_acked";

const VOLATILE_KEY = "kms:ceremony:pending";

const fingerprint = (code: string): string => createHash("sha256").update(code, "utf8").digest("hex");

export interface PendingCeremony {
  ceremony_id: string;
  passphrase: string;
  recipients: { index: number; recipient: string; fingerprint: string }[];
  threshold: number;
  phase: "initiated" | "vl1_acked";
  confirmed: number[];
  initiated_at: string;
  /** Ceremony kind — absent means genesis (backward compat with pre-M9
   *  in-flight pendings; rotation pendings always carry it). */
  kind?: "genesis" | "rotation";
  /** Rotation-only opaque payload — the minted root material travels the
   *  same volatile channel as the passphrase (D9.2): abort-harmless means
   *  a never-committed rotation root never existed. NEVER in PG, NEVER in
   *  logs — same trust domain exactly. */
  rotation?: { generation: number; root_material_b64: string };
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
    // kind/rotation must survive reconstruction exactly — the commit branch
    // depends on them and ext-json bigint-decoding would silently corrupt
    // the rotation generation without normalization (the M2 lesson repeats
    // at every parse boundary).
    const rotation = parsed.rotation
      ? {
          generation: asNumber((parsed.rotation as { generation: unknown }).generation),
          root_material_b64: (parsed.rotation as { root_material_b64: string }).root_material_b64,
        }
      : undefined;
    const pending: PendingCeremony = {
      ceremony_id: typeof parsed.ceremony_id === "string" ? parsed.ceremony_id : "",
      passphrase: parsed.passphrase,
      recipients,
      threshold: asNumber(parsed.threshold),
      phase: parsed.phase === "vl1_acked" ? "vl1_acked" : "initiated",
      confirmed: Array.isArray(parsed.confirmed) ? parsed.confirmed.map((c) => asNumber(c)) : [],
      initiated_at: typeof parsed.initiated_at === "string" ? parsed.initiated_at : "",
      ...(parsed.kind !== undefined ? { kind: parsed.kind } : {}),
      ...(rotation !== undefined ? { rotation } : {}),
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
      ...(pending.kind !== undefined ? { kind: pending.kind } : {}),
      ...(pending.rotation !== undefined ? { rotation_generation: pending.rotation.generation } : {}),
    };
  }

  /** Initiate the ceremony: mint the passphrase, Shamir-split it, email each
   *  recipient share+code, persist ONLY fingerprints/metadata. Returns the
   *  passphrase exactly once — the VL1 surface displays it; the system then
   *  holds it only in the volatile pending store until commit scrubs it. */
  async initiate(options: {
    recipients: string[];
    threshold: number;
    kind?: "genesis" | "rotation";
    rotation?: { generation: number; root_material_b64: string };
  }): Promise<string> {
    // Restart-aware: a volatile pending IS a live ceremony even when RAM was
    // lost — re-initiation is never a silent redo, abort is the explicit path.
    const existing = await this.syncFromVolatile();
    if (this.state !== "idle" || existing !== null) {
      throw new CeremonyStateError("a ceremony is already in flight — one at a time, fleet-wide");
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
      ...(options.kind !== undefined ? { kind: options.kind } : {}),
      ...(options.rotation !== undefined ? { rotation: options.rotation } : {}),
    };
    await this.ports.volatileSet(VOLATILE_KEY, extJsonStringify(volatilePending));
    this.state = "initiated";
    return passphrase;
  }

  /** VL1 — operator engagement acknowledgment (copy-button-forced capture).
   *  The copy is the LAST gesture of the re-ratified flow: when the delivery
   *  threshold is already met, THIS ack is what fires the commit. Idempotent
   *  within the live ceremony — a double-fired copy can never error the
   *  operator out of a completed capture. */
  async ackVl1(): Promise<{ committed: boolean }> {
    const pending = await this.syncFromVolatile();
    if (pending === null) {
      throw new CeremonyStateError("no ceremony is in flight — there is nothing to acknowledge");
    }
    if (this.state === "initiated") {
      this.state = "vl1_acked";
      await this.persistProgress(pending);
    }
    // the double gate (re-ratified 2026-12-20): commit ONLY when BOTH the
    // threshold AND the copy-ack happened — evaluated at both events, never
    // at threshold alone.
    if (this.confirmedShares.size >= pending.threshold) {
      await this.commit(pending.passphrase, pending.ceremony_id);
      return { committed: true };
    }
    return { committed: false };
  }

  /** The passphrase reveal — served from the volatile pending while the
   *  ceremony is live, never after commit (the scrub is the ratified
   *  zero-material invariant). The wire path of the re-ratified ordering:
   *  the copy surface is the LAST step, potentially days after initiation
   *  in a fresh session — the multi-day VL2 window makes initiation-time
   *  disclosure unworkable. Same trust domain as the volatile store itself:
   *  zero new exposure at-rest. */
  async revealPassphrase(): Promise<string> {
    const pending = await this.syncFromVolatile();
    if (pending === null) {
      throw new CeremonyStateError("no ceremony is in flight — there is nothing to reveal");
    }
    return pending.passphrase;
  }

  /** VL2 — delivery proof: the recipient pastes/dictates their confirmation
   *  code. Verified against the stored fingerprint — the cleartext code is
   *  never in the system to compare against. Valid in ANY live pre-commit
   *  phase (re-ratified ordering 2026-12-20: email proofs and the copy-ack
   *  are order-agnostic); the commit is double-gated — K confirmations AND
   *  the VL1 ack, never threshold alone. */
  async confirmVl2(shareIndex: number, code: string): Promise<{ committed: boolean }> {
    const pending = await this.syncFromVolatile();
    if (this.state === "idle" || pending === null) {
      throw new CeremonyStateError("no ceremony is in flight — there is nothing to confirm");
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
    // The double gate (re-ratified 2026-12-20): threshold alone NEVER
    // commits — the copy-ack is mandatory, so a ceremony whose proofs all
    // landed stays open until the operator captures the passphrase.
    // The committed truth is THIS ceremony's commit, never the platform
    // anchor state — after genesis the anchor is sealed forever, so an
    // anchorSealed() derivation lies for every rotation (M9 bug captured
    // by the rotation spec: the dialog jumped to completion at the FIRST
    // confirmation while nothing had committed).
    if (this.confirmedShares.size >= pending.threshold && this.state === "vl1_acked") {
      await this.commit(pending.passphrase, pending.ceremony_id);
      return { committed: true };
    }
    return { committed: false };
  }

  /** Commit — ordering invariant: anchor BEFORE distribution for genesis;
   *  the rotation path delegates to its own module because its arithmetic
   *  differs physically (piece 10: adopt/rewrap/state-entry, never a plain
   *  anchor write). */
  private async commit(passphrase: string, ceremonyId: string): Promise<void> {
    const pending = await this.syncFromVolatile();
    if (pending?.kind === "rotation") {
      if (this.ports.commitRotation === undefined || pending.rotation === undefined) {
        throw new CeremonyStateError("rotation ceremony without rotation commit wiring — the runtime is mis-composed");
      }
      await this.ports.commitRotation({
        passphrase,
        ceremonyId,
        generation: pending.rotation.generation,
        rootMaterial: Buffer.from(pending.rotation.root_material_b64, "base64"),
      });
    } else {
      const root = this.ports.rootMaterial();
      const wrapped = sealAnchorWithPassphrase(passphrase, root);
      // genesis seals the CURRENT mesh generation — never a hardcoded 1:
      // the first ceremony is generation 1 by construction, but the anchor
      // label must always mirror the mesh truth or DR restores a lie.
      const generation = this.ports.rootGeneration !== undefined ? this.ports.rootGeneration() : 1;
      await this.ports.writeAnchor({ generation, wrapped_root: wrapped });
      // distribution happens strictly after the anchor exists.
      await this.ports.publishEvent("galahad.anchor_committed");
    }
    // the commit marker row — the exact derivation source for the custody
    // dashboard's last-ceremony metadata (never ambiguous across redos).
    await this.ports.pgInsert({ kind: "ceremony_committed", ceremony_id: ceremonyId });
    // scrub first-degree custody material: the system forgets the passphrase
    // forever — it now lives only in the recipients' Shamir custody.
    await this.ports.volatileDelete(VOLATILE_KEY);
    // the ceremony is OVER — the machine returns to idle exactly like a
    // post-restart reconstruction finds it (volatile scrubbed = no pending).
    // Confirmed shares die with the ceremony they belonged to: leaking them
    // into the next one would corrupt its threshold arithmetic.
    this.confirmedShares.clear();
    this.state = "idle";
  }

  /** Abort — harmless pre-commit: volatile scrubbed, the ceremony can
   *  restart cleanly. Refused honestly when nothing is in flight: post-commit
   *  there is no pending by construction (the volatile died at commit), and
   *  aborting emptiness would lie about what happened. */
  async abort(): Promise<void> {
    const pending = await this.syncFromVolatile();
    if (pending === null) {
      throw new CeremonyStateError("no ceremony is in flight — there is nothing to abort");
    }
    await this.ports.volatileDelete(VOLATILE_KEY);
    this.confirmedShares.clear();
    this.state = "idle";
  }

  /** Verify a passphrase against an anchor blob — intrinsic AEAD: correct
   *  passphrase opens, wrong one integrity-fails. Never a hash comparison. */
  async verifyPassphrase(passphrase: string, wrappedRoot: string): Promise<boolean> {
    const opened = openAnchorWithPassphrase(passphrase, wrappedRoot);
    return opened !== null && opened.length === 32;
  }
}
