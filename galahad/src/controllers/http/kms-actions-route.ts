/**
 * kms-actions-route — the KMS RPC surface, declared as RpcRoute[] and
 * served exclusively through makeRpcRouter. Thin transport controllers
 * (controller-boundary): validation + ONE service call + error mapping.
 *
 * The six M2 actions (feature-field-security-fle piece 11) plus the
 * dev-only fixture outbox. ALL routes are auth "user" + admin-permission
 * provisional shape (M2 ledgered decision — the real MFA-stepup admin
 * permission model is M8 scope). The provenance gate is NEVER relaxed:
 * unsigned direct calls are impossible in every mode, KMS_FIXTURE only
 * adds the outbox route.
 *
 * Error mapping: custody/ceremony domain errors surface as RFC7807 400
 * with the stable machine `internal_code` in the body (FLE_CUSTODY_UNSEALED
 * is the codified fail-closed surface — piece 11 F11.3 binding).
 */

import { randomBytes } from "node:crypto";
import {
  Permission,
  ValidationError,
  FleCustodyUnsealedError,
  type RpcRoute,
} from "@primebrick/sdk";
import { CeremonyStateError, CeremonyCodeMismatchError } from "../../services/ceremony-machine.js";
import { getKmsRuntime, getFixtureOutbox, custodyStatus, KMS_FIXTURE_ENABLED, rotationInFlight } from "../../services/kms-runtime.js";

/** Domain errors → RFC7807 400 with stable machine codes. Unknown errors
 *  rethrow untouched (they are bugs/infra failures → 500, honestly). */
function rethrowMapped(err: unknown): never {
  if (err instanceof FleCustodyUnsealedError) {
    throw new ValidationError(err.message, "FLE_CUSTODY_UNSEALED");
  }
  if (err instanceof CeremonyStateError) {
    throw new ValidationError(err.message, "KMS_CEREMONY_STATE");
  }
  if (err instanceof CeremonyCodeMismatchError) {
    throw new ValidationError(err.message, "KMS_CEREMONY_CODE_MISMATCH");
  }
  throw err;
}

interface CeremonyInitiateBody {
  recipients: string[];
}

interface Vl2ConfirmBody {
  share_index: number;
  code: string;
}

interface UnwrapProbeBody {
  wrapped: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const kmsActionRoutes: RpcRoute[] = [
  {
    method: "GET",
    path: "/api/v1/actions/kms-status",
    auth: "user",
    permissions: [Permission.GALAHAD_INITIALIZE, Permission.GALAHAD_ROTATE],
    openapi: {
      summary: "Mesh custody status",
      description:
        "The custody dashboard truth: root presence, anchor seal state, generation, the pending ceremony resumption state and the last committed ceremony's recipient delivery metadata. Derived from ground truth (PG anchor/ledger + the volatile pending) — NEVER key material: no passphrase, no share, no confirmation code ever leaves this surface. Read-only — never mutates custody.",
      tags: ["kms"],
      responseSchema: {
        type: "object",
        properties: {
          mesh_root_present: { type: "boolean" },
          anchor_sealed: { type: "boolean" },
          generation: { type: ["integer", "null"] },
          ceremony: { type: ["object", "null"] },
          last_ceremony: { type: ["object", "null"] },
        },
      },
    },
    handler: async () => {
      try {
        return await custodyStatus();
      } catch (err) {
        // pre-onReady window — the truthful answer is "nothing present yet"
        if (err instanceof Error && err.message.includes("not booted")) {
          return {
            mesh_root_present: false,
            anchor_sealed: false,
            generation: null,
            ceremony: null,
            last_ceremony: null,
          };
        }
        throw err;
      }
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/kms-ceremony-initiate",
    auth: "user",
    permissions: [Permission.GALAHAD_INITIALIZE],
    // The ratified step-up (piece 11: permission kms.initialize + step-up
    // MFA) — minting the master passphrase is the highest-impact operation
    // the platform owns; the operator re-proves presence with TOTP.
    mfa: { action: "initialize", target_resource: "kms_anchor" },
    openapi: {
      summary: "Initiate the anchor ceremony",
      description:
        "Mints the one-time master passphrase, splits it into Shamir shares and distributes share+confirmation-code to each recipient by email. The passphrase returns in this response ONE TIME (VL1 copy surface) — the system never persists it in cleartext.",
      tags: ["kms"],
      requestSchema: {
        type: "object",
        required: ["recipients"],
        properties: {
          recipients: { type: "array", items: { type: "string", format: "email" }, minItems: 2 },
        },
      },
    },
    body: (raw): CeremonyInitiateBody => {
      const body = raw as Record<string, unknown>;
      const recipients = body?.recipients;
      if (!Array.isArray(recipients) || recipients.length < 2) {
        throw new ValidationError("Request body must be { recipients: string[] } with at least 2 recipients");
      }
      if (!recipients.every((r) => typeof r === "string" && EMAIL_RE.test(r))) {
        throw new ValidationError("every recipient must be a valid email address");
      }
      return { recipients: recipients as string[] };
    },
    handler: async (ctx) => {
      try {
        const { recipients } = ctx.body as CeremonyInitiateBody;
        // K=2 of N — the ratified M2 ceremony arithmetic (piece 11).
        // The passphrase NEVER crosses this wire (re-ratified ordering
        // 2026-12-20): the reveal endpoint serves it at the copy step —
        // the LAST gesture of the ceremony, potentially days later.
        await getKmsRuntime().ceremony.initiate({ recipients, threshold: 2 });
        return { initiated: true };
      } catch (err) {
        rethrowMapped(err);
      }
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/kms-rotation-initiate",
    auth: "user",
    permissions: [Permission.GALAHAD_ROTATE],
    // The ratified step-up (piece 11: permission kms.rotate + step-up MFA —
    // same protection arithmetic as genesis). Rotation re-mints the master
    // passphrase and re-distributes — the highest-impact routine operation.
    mfa: { action: "rotate", target_resource: "kms_anchor" },
    openapi: {
      summary: "Initiate the rotation ceremony",
      description:
        "The piece-10 human ceremony: mints a NEW root generation and a NEW one-time master passphrase, Shamir-splits and distributes to the recipients (custodian refresh is free-form — never bound to the previous custodians). The passphrase returns ONE TIME. At the threshold commit the anchor rewraps every in-window generation, the mesh gains the new generation, and the fleet sweep begins — data stays readable through the whole cycle.",
      tags: ["kms"],
      requestSchema: {
        type: "object",
        required: ["recipients"],
        properties: {
          recipients: { type: "array", items: { type: "string", format: "email" }, minItems: 2 },
        },
      },
    },
    body: (raw): CeremonyInitiateBody => {
      const body = raw as Record<string, unknown>;
      const recipients = body?.recipients;
      if (!Array.isArray(recipients) || recipients.length < 2) {
        throw new ValidationError("Request body must be { recipients: string[] } with at least 2 recipients");
      }
      if (!recipients.every((r) => typeof r === "string" && EMAIL_RE.test(r))) {
        throw new ValidationError("every recipient must be a valid email address");
      }
      return { recipients: recipients as string[] };
    },
    handler: async (ctx) => {
      try {
        const runtime = getKmsRuntime();
        // rotation rotates, never births — genesis is a precondition.
        const generation = runtime.store.currentGeneration();
        if (generation === null || !runtime.store.anchorSealed()) {
          throw new CeremonyStateError("rotation requires a sealed platform — the genesis ceremony is the birth path");
        }
        // the singular machine (D9.3): an active rotation state row means a
        // rotation is already in-flight fleet-wide — refuse honestly BEFORE
        // any ceremony material is minted. The partial unique index is the
        // physical backstop; this is the truthful operator-facing refusal.
        const active = await rotationInFlight();
        if (active) {
          throw new CeremonyStateError("a rotation is already in-flight — the state machine is singular by design; let it complete or investigate the stalled schema");
        }
        const { recipients } = ctx.body as CeremonyInitiateBody;
        // the new root is minted NOW and travels the volatile pending channel
        // exactly like the passphrase (D9.2): abort-harmless means a never-
        // committed rotation root never existed. NEVER in PG, NEVER in logs.
        const rootMaterial = randomBytes(32);
        const nextGeneration = generation + 1;
        await runtime.ceremony.initiate({
          recipients,
          threshold: 2,
          kind: "rotation",
          rotation: { generation: nextGeneration, root_material_b64: rootMaterial.toString("base64") },
        });
        // no passphrase on this wire either — the reveal endpoint owns the
        // exactly-once disclosure channel.
        return { initiated: true, generation: nextGeneration };
      } catch (err) {
        rethrowMapped(err);
      }
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/kms-ceremony-vl1-ack",
    auth: "user",
    permissions: [Permission.GALAHAD_INITIALIZE, Permission.GALAHAD_ROTATE],
    openapi: {
      summary: "VL1 — operator engagement acknowledgment",
      description:
        "Confirms the operator captured the passphrase (copy-button-forced capture in the UI). The LAST gesture of the re-ratified flow (2026-12-20): when the delivery threshold is already met, THIS ack fires the commit — the ceremony is double-gated, never threshold-alone.",
      tags: ["kms"],
    },
    handler: async () => {
      try {
        const outcome = await getKmsRuntime().ceremony.ackVl1();
        return { acknowledged: true, committed: outcome.committed };
      } catch (err) {
        rethrowMapped(err);
      }
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/kms-ceremony-passphrase",
    auth: "user",
    permissions: [Permission.GALAHAD_INITIALIZE, Permission.GALAHAD_ROTATE],
    openapi: {
      summary: "Reveal the pending ceremony passphrase",
      description:
        "Serves the master passphrase from the volatile pending store while the ceremony is live — the wire path of the re-ratified ordering (2026-12-20): the copy surface is the LAST step of the guided flow, potentially days after initiation in a fresh session. Post-commit the volatile is scrubbed and the reveal refuses — the exactly-once disclosure invariant is physical.",
      tags: ["kms"],
    },
    handler: async () => {
      try {
        const passphrase = await getKmsRuntime().ceremony.revealPassphrase();
        return { passphrase };
      } catch (err) {
        rethrowMapped(err);
      }
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/kms-ceremony-vl2-confirm",
    auth: "user",
    permissions: [Permission.GALAHAD_INITIALIZE, Permission.GALAHAD_ROTATE],
    openapi: {
      summary: "VL2 — recipient delivery proof",
      description:
        "A recipient's confirmation code proves the share email was delivered. K=2 confirmations commit the anchor — the durability chain seals.",
      tags: ["kms"],
      requestSchema: {
        type: "object",
        required: ["share_index", "code"],
        properties: {
          share_index: { type: "integer" },
          code: { type: "string" },
        },
      },
    },
    body: (raw): Vl2ConfirmBody => {
      const body = raw as Record<string, unknown>;
      // ext-json wire codec: integers arrive as bigint — accept both and
      // normalize to number (share indices are tiny, never near unsafe range).
      const si = body?.share_index;
      if ((typeof si !== "number" && typeof si !== "bigint") || typeof body?.code !== "string" || body.code.length === 0) {
        throw new ValidationError("Request body must be { share_index: number, code: string }");
      }
      return { share_index: Number(si), code: body.code };
    },
    handler: async (ctx) => {
      try {
        const { share_index, code } = ctx.body as Vl2ConfirmBody;
        const runtime = getKmsRuntime();
        const outcome = await runtime.ceremony.confirmVl2(share_index, code);
        return { confirmed: true, committed: outcome.committed };
      } catch (err) {
        rethrowMapped(err);
      }
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/kms-ceremony-abort",
    auth: "user",
    permissions: [Permission.GALAHAD_INITIALIZE, Permission.GALAHAD_ROTATE],
    openapi: {
      summary: "Abort the pending ceremony",
      description:
        "Abort-harmless by design (piece 11 ratified): pre-commit nothing is committed, the volatile pending is scrubbed, the ceremony can restart cleanly. The explicit discard path — note that closing the dialog is NEVER a loss since the reveal endpoint re-serves the passphrase: abort is for starting over with fresh custodians, never for recovering a closed window.",
      tags: ["kms"],
    },
    handler: async () => {
      try {
        await getKmsRuntime().ceremony.abort();
        return { aborted: true };
      } catch (err) {
        rethrowMapped(err);
      }
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/kms-wrap-probe",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_ADMIN],
    openapi: {
      summary: "Custody wrap probe",
      description:
        "Wraps fresh random key material with the mesh root — the custody write-path probe. Fail-closed pre-anchor: refuses with the codified FLE_CUSTODY_UNSEALED error.",
      tags: ["kms"],
    },
    handler: async () => {
      try {
        const wrapped = await getKmsRuntime().provider.wrap(randomBytes(32));
        return { wrapped };
      } catch (err) {
        rethrowMapped(err);
      }
    },
  },
  {
    method: "POST",
    path: "/api/v1/actions/kms-unwrap-probe",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_ADMIN],
    openapi: {
      summary: "Custody unwrap probe",
      description:
        "Unwraps a blob previously produced by the wrap probe. AEAD success IS the roundtrip proof — roundtrip_ok=true iff no integrity exception occurred.",
      tags: ["kms"],
      requestSchema: {
        type: "object",
        required: ["wrapped"],
        properties: { wrapped: { type: "string" } },
      },
    },
    body: (raw): UnwrapProbeBody => {
      const body = raw as Record<string, unknown>;
      if (typeof body?.wrapped !== "string" || body.wrapped.length === 0) {
        throw new ValidationError("Request body must be { wrapped: string }");
      }
      return { wrapped: body.wrapped };
    },
    handler: async (ctx) => {
      try {
        const { wrapped } = ctx.body as UnwrapProbeBody;
        await getKmsRuntime().provider.unwrap(wrapped);
        return { roundtrip_ok: true };
      } catch (err) {
        rethrowMapped(err);
      }
    },
  },
];

// Dev-fixture outbox — the mailbox stand-in, mounted ONLY in KMS_FIXTURE=1
// mode (never in production): in the real world these codes exist only
// inside the recipients' emails. The route literally does not exist in
// production mode — there is no flag check to bypass at runtime.
if (KMS_FIXTURE_ENABLED) {
  kmsActionRoutes.push({
    method: "GET",
    path: "/api/v1/actions/kms-fixture-outbox",
    auth: "user",
    permissions: [Permission.AUTHENTICATED_ADMIN],
    openapi: {
      summary: "Dev fixture outbox",
      description:
        "KMS_FIXTURE dev mode only — exposes the confirmation codes captured before the email transport, standing in for the mailbox.",
      tags: ["kms"],
    },
    handler: async () => ({
      codes: getFixtureOutbox().map((m) => m.code),
      recipients: getFixtureOutbox().map((m) => ({ to: m.to, share_index: m.share_index })),
    }),
  });
}
