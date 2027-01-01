/**
 * WebauthnService — passkey ceremonies on the Ory chain (E4-W3 rewrite).
 *
 * The casdoor-era implementation relayed ceremonies to casdoor's webauthn
 * endpoints with a session-cookie stash; this implementation drives the
 * kratos browser flows server-side (measured choreography, census-closure
 * W3 in iam-casdoor-retirement.md):
 *
 *  - ENROLLMENT (signup): the kratos settings flow carries the complete
 *    publicKey creation options in webauthn_register_trigger. Mechanically
 *    session-bound → the user re-verifies their password, the fresh session
 *    is consumed transiently (never retained: a retained kratos session
 *    would survive the ratifica-A consent revocation by construction).
 *  - SIGNIN: username-first passwordless dance — hydra login challenge held
 *    pending (same orchestration as the password chain), the kratos login
 *    browser flow issues the challenge after the identifier submit +
 *    re-fetch, the assertion completes the verification, hydra is told
 *    "authenticated" and the token set is the same the password login mints.
 *  - MANAGEMENT: the local user_passkeys mirror carries the platform
 *    metadata (label/os/device/last_used — kratos tracks none of them);
 *    the cryptographic truth lives in kratos only. Removal rides the
 *    settings flow webauthn_remove node (hex credential ids) behind the
 *    same re-verification doctrine.
 *
 * R18 continuity: unknown users receive well-formed fake ceremonies,
 * byte-shape indistinguishable; the true reason lives in auth_events only.
 */

import { isAuthMethodAvailable, extJsonParse, extJsonStringify, logger } from "@primebrick/sdk";
import { getAuthConfig } from "../config.js";
import { InvitationService } from "./invitation.service.js";
import { getUserService } from "./user.service.js";
import { CasdoorService } from "./casdoor.service.js";
import { DomainService } from "../../../db/domain-service.js";
import { UserPasskeyEntity } from "../user_passkey_entity.js";
import { field, Filter, DAL_NOW } from "@primebrick/dal-pg";
import { sendEmail } from "./email-sender.js";
import { requireActor, runAsSystem } from "@primebrick/sdk";
import { parseUserAgent, truncateUserAgent } from "../utils/ua-parser.js";
import { type TokenSet } from "./auth-session.service.js";
import { getAuthEventsService, type AuthRequestContext } from "./auth-events.service.js";
import {
  ApiError,
  UnauthorizedError,
  NotFoundError,
  RedisUnavailableError,
} from "../../../http/api-errors.js";
import { randomBase64Url } from "../../../crypto-utils.js";
import { getCachePort } from "../../../cache/cache-port-holder.js";
import { getOryConfig, type OryConfig } from "./ory/ory-config.js";
import {
  reverifyPasswordSession,
  openSettingsFlow,
  openSettingsFlowResilient,
  submitSettingsFlow,
  openLoginBrowserFlow,
  submitLoginBrowserFlow,
  refetchLoginFlow,
  whoamiWithJar,
  makeKratosJar,
  flowNodes,
  csrfOf,
  extractWebauthnTrigger,
  type KratosJarState,
} from "./ory/kratos-flows.js";
import {
  beginHydraLoginDance,
  completeHydraDance,
} from "./ory/ory-login.orchestrator.js";

// --- Result types ---------------------------------------------------------

export interface WebauthnBeginResult {
  nonce: string;
  options: unknown;
}

export interface WebauthnSigninFinishResult {
  success: true;
  user: unknown;
  /** Resolved user_profiles.uuid (for auth event logging). */
  user_uuid?: string;
  /** Issued token set — the TRANSPORT layer writes the cookies (never serialized in the JSON body). */
  tokens: TokenSet;
}

export interface WebauthnCredentialInfo {
  id: string;
  aaguid?: string;
  transports?: string[];
  created_at?: string;
  last_used_at?: string;
  label?: string | null;
  authenticator_attachment?: string;
  user_agent?: string;
  os?: string;
  device_model?: string;
}

// --- R18 anti-enumeration fake ceremony -------------------------------------
//
// The wire NEVER forwards the user-existence oracle: unknown users and
// existing users without passkeys both receive well-formed fake publicKey
// options, byte-shape identical to a real ceremony response. The fake session
// is stashed under a sentinel so signinFinish fails uniformly without ever
// reaching kratos. The true reason is preserved in the audit plane
// (auth_events) — the wire stays uniform, the SIEM keeps the oracle detail.

const FAKE_SESSION_SENTINEL = "__r18_fake_ceremony__";

function buildFakePublicKeyOptions(origin: string): { publicKey: Record<string, unknown> } {
  const rpId = new URL(origin).hostname;
  return {
    publicKey: {
      challenge: randomBase64Url(32),
      rpId,
      allowCredentials: [
        {
          type: "public-key",
          id: randomBase64Url(32),
        },
      ],
      timeout: 60000,
      userVerification: "preferred",
    },
  };
}

// --- ceremony state relay (Redis-backed, multi-instance) ---------------------
//
// The begin → finish gap is minutes-long user time; the kratos/hydra state
// survives BE restarts in Redis (same doctrine as the casdoor-era relay).
// Signin and enrollment park DIFFERENT shapes — signin carries the hydra
// dance + the login-flow jar, enrollment the settings-flow session.

const RELAY_TTL_MS = 5 * 60 * 1000; // 5 min — matches the kratos flow lifespan

interface SigninRelayState {
  kind: "signin";
  login_challenge: string;
  flow_id: string;
  kratos_jar: KratosJarState;
  hydra_jar: KratosJarState;
  csrf: string;
  username: string;
}

interface SignupRelayState {
  kind: "signup";
  flow_id: string;
  jar_state: KratosJarState;
  session_token: string;
  csrf: string;
  user_uuid: string;
}

function signinRelayKey(nonce: string): string {
  return `webauthn:signin:${nonce}`;
}
function signupRelayKey(nonce: string): string {
  return `webauthn:signup:${nonce}`;
}

async function stashRelay(key: string, state: SigninRelayState | SignupRelayState | typeof FAKE_SESSION_SENTINEL): Promise<string> {
  const nonce = key.slice(key.lastIndexOf(":") + 1);
  const port = getCachePort();
  if (!port) {
    throw new RedisUnavailableError(
      "Redis is required for WebAuthn ceremony relay but is not available. " +
        "Passkey ceremonies cannot proceed without Redis. Form-based login still works.",
    );
  }
  const payload = typeof state === "string" ? state : extJsonStringify(state);
  try {
    await port.set(key, payload, RELAY_TTL_MS);
  } catch (e) {
    logger.warn(`webauthn relay stash failed: ${e}`, { tags: ["auth"] });
  }
  return nonce;
}

async function popRelay<T>(key: string): Promise<T | typeof FAKE_SESSION_SENTINEL | null> {
  const port = getCachePort();
  if (!port) {
    throw new RedisUnavailableError(
      "Redis is required for WebAuthn ceremony relay but is not available. " +
        "Passkey ceremonies cannot proceed without Redis. Form-based login still works.",
    );
  }
  let raw: string | null = null;
  try {
    raw = (await port.get(key)) as string | null;
    await port.del(key).catch(() => undefined);
  } catch (e) {
    logger.warn(`webauthn relay pop failed: ${e}`, { tags: ["auth"] });
    return null;
  }
  if (!raw) return null;
  if (raw === FAKE_SESSION_SENTINEL) return FAKE_SESSION_SENTINEL;
  try {
    return extJsonParse(raw) as T;
  } catch {
    return null;
  }
}

function newNonce(): string {
  return crypto.randomUUID();
}

/** base64url credential id (browser/mirror form) → hex (kratos removal form). */
function credIdB64uToHex(b64u: string): string {
  return Buffer.from(b64u, "base64url").toString("hex");
}

export class WebauthnService extends DomainService<Record<string, unknown>> {
  constructor(
    private casdoor: CasdoorService,
  ) {
    // The service owns `user_passkeys` — `svc` is bound to the passkey entity.
    super({
      entity: UserPasskeyEntity,
      list: {
        searchableKeys: ["label", "credential_id"],
        filterableKeys: new Set(["user_profile_uuid", "credential_id", "aaguid"]),
        defaultSort: { key: "created_at", dir: "desc" },
      },
    });
  }

  /**
   * The ory engine config or a loud 503 — passkey ceremonies on the ory
   * chain are impossible when the deployment is not ory-engined.
   */
  private async requireOryEngine(): Promise<OryConfig> {
    const oryCfg = await getOryConfig();
    if (!oryCfg) {
      throw new ApiError(
        "/errors/ory-not-configured",
        "Identity engine is not configured",
        503,
        "The Ory identity engine is not configured on this deployment.",
        { internal_code: "ORY_NOT_CONFIGURED", severity: "HIGH" },
      );
    }
    return oryCfg;
  }

  // --- user_passkeys mirror (platform metadata plane) ------------------------

  private async createPasskey(data: {
    user_profile_uuid: string;
    credential_id: string;
    aaguid?: string;
    transports?: string[];
    label?: string;
    last_used_at?: Date;
    authenticator_attachment?: string;
    user_agent?: string;
    os?: string;
    device_model?: string;
  }): Promise<string> {
    const row = await this.svc.create({
      user_profile_uuid: data.user_profile_uuid,
      credential_id: data.credential_id,
      aaguid: data.aaguid,
      transports: data.transports,
      label: data.label,
      last_used_at: data.last_used_at,
      authenticator_attachment: data.authenticator_attachment,
      user_agent: data.user_agent,
      os: data.os,
      device_model: data.device_model,
    });
    return row.uuid as string;
  }

  private async findPasskeyByCredentialId(credentialId: string): Promise<UserPasskeyEntity | null> {
    return this.svc.find<UserPasskeyEntity>(
      null,
      {
        filters: [
          Filter.fieldValue(field(UserPasskeyEntity, "credential_id" as any), "=", credentialId),
        ],
        throwIfNotFound: false,
      },
    );
  }

  private async findPasskeysByUserProfileUuid(userProfileUuid: string): Promise<UserPasskeyEntity[]> {
    const rows = await this.svc.query<UserPasskeyEntity>(
      null,
      {
        filters: [
          Filter.fieldValue(field(UserPasskeyEntity, "user_profile_uuid" as any), "=", userProfileUuid),
        ],
      },
    );
    return rows as UserPasskeyEntity[];
  }

  /** Count passkeys for a user profile — the has_passkey flag plane. */
  async countPasskeysByUserProfileUuid(userProfileUuid: string): Promise<number> {
    const rows = await this.findPasskeysByUserProfileUuid(userProfileUuid);
    return rows.length;
  }

  /**
   * Delete EVERY passkey row of a user — the admin-reset mirror cleanup
   * (W3.5-C), fired only when the operator checked include_passkeys. All
   * rows die: the kratos webauthn credential deletion dangles every mirror.
   */
  async deleteAllPasskeysForUserProfile(userProfileUuid: string): Promise<void> {
    const rows = await this.findPasskeysByUserProfileUuid(userProfileUuid);
    for (const row of rows) {
      await this.svc.purge(row.uuid, row.version);
    }
  }

  private async deletePasskeyByCredentialId(credentialId: string): Promise<void> {
    const existing = await this.findPasskeyByCredentialId(credentialId);
    if (existing) {
      // physical purge — the table carries no tombstone column; svc.delete
      // throws 'no @DeletableField' here and the best-effort caller swallow
      // turned every passkey removal into a zombie mirror row (has_passkey
      // stuck true forever). Latent production bug cured in W3.5-C.
      await this.svc.purge(existing.uuid, existing.version);
    }
  }

  private async updatePasskeyLastUsed(credentialId: string): Promise<void> {
    const existing = await this.findPasskeyByCredentialId(credentialId);
    if (!existing) return;
    await this.svc.update(existing.uuid, {
      last_used_at: DAL_NOW,
      version: existing.version,
    });
  }

  // --- Signup (enrollment) -------------------------------------------------

  /**
   * Begin a passkey enrollment ceremony. The user re-verifies their password
   * (session-bound kratos settings flow — never a retained session); the
   * publicKey creation options come from the webauthn_register_trigger node.
   */
  async signupBegin(userUuid: string, currentPassword: string): Promise<WebauthnBeginResult> {
    const cfg = await getAuthConfig();
    if (!isAuthMethodAvailable(cfg.passkey_policy)) {
      throw new ApiError(
        "/errors/webauthn-disabled",
        "WebAuthn is not enabled",
        503,
        "Passkey enrollment is not enabled on this deployment.",
        { internal_code: "webauthn_disabled", severity: "LOW" },
      );
    }
    const oryCfg = await this.requireOryEngine();

    const profile = await getUserService().getByUuid(userUuid);
    if (!profile) {
      throw new NotFoundError("User profile not found", {
        internal_code: "USER_PROFILE_NOT_FOUND",
      });
    }
    const org = profile.idp_org || cfg.idp_organization || "";
    const username = profile.idp_username || "";
    const session = await reverifyPasswordSession(`${org}:${username}`, currentPassword, oryCfg);
    if (!session) {
      throw new UnauthorizedError("The current password is incorrect", {
        internal_code: "WRONG_PASSWORD",
      });
    }

    // W3.5-C — substrate-resilient open: for MFA-enabled identities kratos
    // demands aal2 on the settings flow, and the fresh re-verification
    // session is aal1 by construction. The stashed login session is the
    // aal2 substrate; the re-verification stays the password-knowledge proof
    // (and the fallback substrate for factorless first enrollments).
    const { flow, jar, session_token: substrateToken } = await openSettingsFlowResilient(
      oryCfg,
      userUuid,
      session.session_token,
    );
    const nodes = flowNodes(flow);
    const trigger = extractWebauthnTrigger(nodes, "webauthn_register_trigger");
    const csrf = csrfOf(nodes);
    if (!trigger || !csrf || !flow.id) {
      throw new ApiError(
        "/errors/webauthn-enroll-surface-missing",
        "Passkey enrollment surface unavailable",
        502,
        "The identity engine did not emit a passkey enrollment surface.",
        { internal_code: "WEBAUTHN_ENROLL_SURFACE_MISSING", severity: "HIGH" },
      );
    }

    const nonce = newNonce();
    await stashRelay(signupRelayKey(nonce), {
      kind: "signup",
      flow_id: flow.id,
      jar_state: jar.entries(),
      session_token: substrateToken,
      csrf,
      user_uuid: userUuid,
    });
    return { nonce, options: trigger };
  }

  /**
   * Finish a passkey enrollment ceremony — the attestation rides the parked
   * settings flow; the mirror row carries the platform metadata; the user
   * receives the passkey-activated notification (product behavior preserved).
   */
  async signupFinish(
    nonce: string,
    credential: unknown,
    userAgent?: string,
    authenticatorAttachment?: string,
    platformVersion?: string,
  ): Promise<{ success: true }> {
    const oryCfg = await this.requireOryEngine();
    const state = await popRelay<SignupRelayState>(signupRelayKey(nonce));
    if (!state || typeof state === "string" || state.kind !== "signup") {
      throw new UnauthorizedError("WebAuthn session expired or not found", {
        internal_code: "webauthn_session_expired",
      });
    }

    const jar = makeKratosJar(state.jar_state);
    const submit = await submitSettingsFlow(oryCfg, state.session_token, jar, state.flow_id, {
      method: "webauthn",
      csrf_token: state.csrf,
      webauthn_register: extJsonStringify(credential),
      webauthn_register_displayname: "passkey",
    });
    if (submit.status !== 200 || submit.flow?.state !== "success") {
      throw new ApiError(
        "/errors/webauthn-enrollment-failed",
        "Passkey enrollment failed",
        400,
        "The identity engine rejected the passkey attestation",
        { internal_code: "webauthn_ceremony_failed", severity: "HIGH" },
      );
    }

    // Mirror write + notification — best-effort: the credential is live in
    // kratos; a mirror failure must never fail the completed ceremony.
    try {
      const cred = credential as { id?: string };
      const credentialId = cred?.id;
      if (credentialId) {
        const profile = await getUserService().getByUuid(state.user_uuid);
        if (profile) {
          const existing = await this.findPasskeyByCredentialId(credentialId);
          if (!existing) {
            const uaInfo = userAgent ? parseUserAgent(userAgent, platformVersion) : {};
            await runAsSystem(() =>
              this.createPasskey({
                user_profile_uuid: profile.uuid,
                credential_id: credentialId,
                authenticator_attachment: authenticatorAttachment,
                user_agent: userAgent ? truncateUserAgent(userAgent) : undefined,
                os: uaInfo.os,
                device_model: uaInfo.device_model,
              }),
            );
          }

          const invitationService = new InvitationService(this.casdoor);
          const alertLink = await invitationService.generateAlertLink(profile.uuid, "passkey-activated");
          const adminMailto = await invitationService.generateAdminMailto(
            profile.display_name ?? "",
            profile.email ?? "",
          );
          await sendEmail({
            template_code: "passkey_activated",
            language_iso: "en-US",
            to: [profile.email ?? ""].filter((e) => e.length > 0),
            variables: {
              display_name: profile.display_name ?? "",
              passkey_label: "",
              alert_link: alertLink,
              admin_mailto: adminMailto,
            },
          });
        }
      }
    } catch (trackingErr) {
      logger.error("Failed to track passkey in PG:", { tags: ["auth"], error: trackingErr });
    }

    return { success: true };
  }

  // --- Signin --------------------------------------------------------------

  /**
   * Begin a passkey signin ceremony — the username-first dance: hydra login
   * challenge held pending, kratos login flow issues the challenge after the
   * identifier submit + re-fetch (measured choreography).
   */
  async signinBegin(
    username: string | undefined,
    origin: string,
    requestCtx?: AuthRequestContext,
  ): Promise<WebauthnBeginResult> {
    const cfg = await getAuthConfig();
    if (!isAuthMethodAvailable(cfg.passkey_policy)) {
      throw new ApiError(
        "/errors/webauthn-disabled",
        "WebAuthn is not enabled",
        503,
        "Passkey sign-in is not enabled on this deployment.",
        { internal_code: "webauthn_disabled", severity: "LOW" },
      );
    }
    const oryCfg = await this.requireOryEngine();

    const org = cfg.idp_organization!;
    const keyed = (username ?? "").trim();
    const loginKey = keyed.includes("@") ? keyed.toLowerCase() : keyed;
    const identifier = `${org}:${loginKey}`;

    // leg 1 — the hydra dance starts NOW (same orchestration as passwords):
    // the challenge stays pending across the whole ceremony.
    const dance = await beginHydraLoginDance(oryCfg);
    if (!dance) {
      throw new ApiError(
        "/errors/webauthn-chain-error",
        "Passkey sign-in unavailable",
        502,
        "The sign-in chain could not be initiated.",
        { internal_code: "webauthn_chain_error", severity: "HIGH" },
      );
    }

    const fail = async (reason: string, auditReason: string): Promise<never> => {
      await dance.rejectChallenge(reason);
      await getAuthEventsService().insertEvent({
        event_type: "login_failed",
        success: false,
        attempted_username: username,
        failure_reason: auditReason.slice(0, 480),
        request_ctx: requestCtx,
      });
      throw new ApiError(
        "/errors/webauthn-chain-error",
        "Passkey sign-in unavailable",
        502,
        "The sign-in chain could not be completed.",
        { internal_code: "webauthn_chain_error", severity: "HIGH" },
      );
    };

    // leg 2 — kratos login browser flow: submit the identifier with the
    // webauthn method, then re-fetch — the flow NOW carries the login trigger
    // with the challenge inside (the 422 is the designed intermediate answer).
    const { flow, jar } = await openLoginBrowserFlow(oryCfg);
    if (!flow.id) return fail("flow uncreateable", "webauthn_begin: login flow uncreateable");
    const csrf1 = csrfOf(flowNodes(flow));
    if (!csrf1) return fail("csrf missing", "webauthn_begin: csrf missing");

    await submitLoginBrowserFlow(oryCfg, jar, flow.id, {
      method: "webauthn",
      csrf_token: csrf1,
      identifier,
    });
    const refetched = await refetchLoginFlow(oryCfg, jar, flow.id);
    const nodes = flowNodes(refetched);
    const trigger = extractWebauthnTrigger(nodes, "webauthn_login_trigger");
    const csrf = csrfOf(nodes) ?? csrf1;

    if (!trigger) {
      // R18 — the oracle never crosses the wire: unknown user / no passkeys →
      // a well-formed fake ceremony, indistinguishable; the truth in auth_events.
      await dance.rejectChallenge("no such passkey user");
      await getAuthEventsService().insertEvent({
        event_type: "login_failed",
        success: false,
        attempted_username: username,
        failure_reason: "webauthn_begin: no login trigger (unknown user or no passkeys)",
        request_ctx: requestCtx,
      });
      const nonce = newNonce();
      await stashRelay(signinRelayKey(nonce), FAKE_SESSION_SENTINEL);
      return { nonce, options: buildFakePublicKeyOptions(origin) };
    }

    const nonce = newNonce();
    await stashRelay(signinRelayKey(nonce), {
      kind: "signin",
      login_challenge: dance.loginChallenge,
      flow_id: flow.id,
      kratos_jar: jar.entries(),
      hydra_jar: dance.jar.entries(),
      csrf,
      username: identifier,
    });
    return { nonce, options: trigger };
  }

  /**
   * Finish a passkey signin ceremony — the assertion completes the kratos
   * verification, hydra is told "authenticated" with the truthful assurance,
   * and the success tail is the shared one (profile/roles/suspension gates).
   */
  async signinFinish(
    nonce: string,
    credential: unknown,
    origin: string,
    requestCtx?: AuthRequestContext,
  ): Promise<WebauthnSigninFinishResult> {
    const oryCfg = await this.requireOryEngine();
    const state = await popRelay<SigninRelayState>(signinRelayKey(nonce));
    if (!state) {
      throw new UnauthorizedError("WebAuthn session expired or not found", {
        internal_code: "webauthn_session_expired",
      });
    }
    if (typeof state === "string") {
      // R18 sentinel — the begin was a fake ceremony: fail uniformly.
      throw new UnauthorizedError("WebAuthn sign-in failed", {
        internal_code: "AUTH_FAILED",
      });
    }

    const fail = async (reason: string): Promise<never> => {
      try {
        const dance = { loginChallenge: state.login_challenge };
        await fetch(
          `${oryCfg.hydra_admin_url}/oauth2/auth/requests/login/reject?login_challenge=${dance.loginChallenge}`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: extJsonStringify({ error: "access_denied", error_description: reason }),
          },
        );
      } catch {
        // best-effort disposal
      }
      await getAuthEventsService().insertEvent({
        event_type: "login_failed",
        success: false,
        attempted_username: state.username,
        failure_reason: `webauthn_finish: ${reason}`.slice(0, 480),
        request_ctx: requestCtx,
      });
      throw new UnauthorizedError("WebAuthn sign-in failed", {
        internal_code: "AUTH_FAILED",
      });
    };

    // the assertion rides the SAME login flow the challenge came from
    const jar = makeKratosJar(state.kratos_jar);
    const submit = await submitLoginBrowserFlow(oryCfg, jar, state.flow_id, {
      method: "webauthn",
      csrf_token: state.csrf,
      identifier: state.username,
      webauthn_login: extJsonStringify(credential),
    });

    // success in the browser-flow world: the session cookie lands in the jar
    const sessionCookie = jar.get("ory_kratos_session");
    if (!sessionCookie) {
      return fail(`assertion refused (status ${submit.status})`);
    }

    const who = await whoamiWithJar(oryCfg, jar);
    if (!who) {
      return fail("session unverifiable after ceremony");
    }

    // factor inspection — users with a second factor must step up. v1 honest
    // boundary (ledgered): passkey+TOTP step-up composition is E5 territory;
    // the explicit 501 never silently authenticates anyone halfway.
    const upFlowRes = await fetch(`${oryCfg.kratos_public_url}/self-service/login/api?aal=aal2`, {
      headers: { Accept: "application/json", cookie: jar.header() },
    });
    const upFlow = (await upFlowRes.text().then((t) => extJsonParse(t)).catch(() => null)) as { ui?: { nodes?: Array<{ group?: string }> } } | null;
    const methods = [...new Set((upFlow?.ui?.nodes ?? []).map((n) => n.group))].filter((g) =>
      ["totp", "webauthn", "lookup_secret"].includes(g as string),
    );
    if (methods.length > 0) {
      await fail("step-up composition not yet available on passkey signin");
      throw new ApiError(
        "/errors/mfa-stepup-unavailable",
        "MFA step-up not yet implemented",
        501,
        "This account requires a second factor. The step-up flow is not yet available on passkey sign-in.",
        { internal_code: "MFA_STEPUP_NOT_IMPLEMENTED", severity: "HIGH" },
      );
    }

    // hydra is told "authenticated" ONLY now — the truthful assurance values
    const hydraJar = makeKratosJar(state.hydra_jar);
    const completed = await completeHydraDance(
      oryCfg,
      state.login_challenge,
      hydraJar as never,
      who.identity_id,
      who.aal,
      who.amr,
    );
    if (!completed.ok) {
      return fail(`hydra completion: ${completed.detail ?? "chain error"}`);
    }

    // the shared success tail — profile resolution, roles gate, suspension
    // gate, audit event: byte-identical truth to the password login.
    const cfg = await getAuthConfig();
    const org = cfg.idp_organization!;
    const loginKey = state.username.slice(org.length + 1);
    const { makeAuthSessionService } = await import("../../../controllers/http/auth/wiring.js");
    const result = await makeAuthSessionService().buildOryLoginSuccess(
      who.identity_id,
      loginKey,
      org,
      completed.tokens as TokenSet,
      state.username,
      requestCtx,
      // W3.5-A — passkey sign-ins carry no bearer session token (browser-flow
      // world): the custody is the session cookie jar itself.
      { jar_state: jar.entries() },
    );

    // best-effort mirror bookkeeping — never fails the completed signin
    try {
      const cred = credential as { id?: string };
      if (cred?.id) {
        await runAsSystem(() => this.updatePasskeyLastUsed(cred.id!));
      }
    } catch (lastUsedErr) {
      logger.error("Failed to bump last_used_at (non-critical):", { tags: ["auth"], error: lastUsedErr });
    }

    await getAuthEventsService().insertEvent({
      event_type: "passkey_signin",
      success: true,
      user_profile_uuid: result.resolved_user_uuid,
      request_ctx: requestCtx,
    });

    return {
      success: true,
      user: result.user_override,
      user_uuid: result.resolved_user_uuid,
      tokens: completed.tokens as TokenSet,
    };
  }

  // --- Passkey management --------------------------------------------------

  /**
   * List the enrolled passkeys of the authenticated user — the mirror is the
   * reading plane: labels/os/device/last_used exist nowhere else (kratos
   * tracks none of them), and enrollment writes both planes atomically enough
   * that the mirror never misses a live credential in practice.
   */
  async listCredentials(userUuid: string): Promise<WebauthnCredentialInfo[]> {
    const passkeys = await this.findPasskeysByUserProfileUuid(userUuid);
    return passkeys.map((pk) => ({
      id: pk.credential_id,
      aaguid: pk.aaguid ?? undefined,
      transports: (pk.transports as string[] | null) ?? undefined,
      label: pk.label ?? null,
      created_at: pk.created_at?.toISOString(),
      last_used_at: pk.last_used_at?.toISOString(),
      authenticator_attachment: pk.authenticator_attachment,
      user_agent: pk.user_agent,
      os: pk.os,
      device_model: pk.device_model,
    }));
  }

  /**
   * Delete one passkey — the credential dies in kratos through the settings
   * flow webauthn_remove node (hex form) behind password re-verification,
   * then the mirror row dies. Ownership is enforced on the mirror first.
   */
  async deleteCredential(
    credentialId: string,
    userUuid: string,
    currentPassword: string,
  ): Promise<{ success: true }> {
    const oryCfg = await this.requireOryEngine();

    const existing = await this.findPasskeyByCredentialId(credentialId);
    if (!existing || existing.user_profile_uuid !== userUuid) {
      throw new NotFoundError("Passkey not found", {
        internal_code: "WEBAUTHN_CREDENTIAL_NOT_FOUND",
      });
    }

    const cfg = await getAuthConfig();
    const profile = await getUserService().getByUuid(userUuid);
    if (!profile) {
      throw new NotFoundError("User profile not found", {
        internal_code: "USER_PROFILE_NOT_FOUND",
      });
    }
    const org = profile.idp_org || cfg.idp_organization || "";
    const username = profile.idp_username || "";
    const session = await reverifyPasswordSession(`${org}:${username}`, currentPassword, oryCfg);
    if (!session) {
      throw new UnauthorizedError("The current password is incorrect", {
        internal_code: "WRONG_PASSWORD",
      });
    }

    const { flow, jar, session_token: substrateToken } = await openSettingsFlowResilient(
      oryCfg,
      userUuid,
      session.session_token,
    );
    const nodes = flowNodes(flow);
    const csrf = csrfOf(nodes);
    if (!csrf || !flow.id) {
      throw new ApiError(
        "/errors/webauthn-delete-surface-missing",
        "Passkey removal surface unavailable",
        502,
        "The identity engine did not emit a csrf token.",
        { internal_code: "WEBAUTHN_DELETE_SURFACE_MISSING", severity: "HIGH" },
      );
    }

    // kratos keys the removal by the HEX credential id — the browser/mirror
    // form is base64url of the same bytes.
    const submit = await submitSettingsFlow(oryCfg, substrateToken, jar, flow.id, {
      method: "webauthn",
      csrf_token: csrf,
      webauthn_remove: credIdB64uToHex(credentialId),
    });
    if (submit.status !== 200 || submit.flow?.state !== "success") {
      throw new ApiError(
        "/errors/webauthn-delete-failed",
        "Failed to delete passkey",
        502,
        "The identity engine refused the credential removal.",
        { internal_code: "webauthn_delete_failed", severity: "HIGH" },
      );
    }

    // mirror delete + notification — best-effort after the truth died
    try {
      await runAsSystem(() => this.deletePasskeyByCredentialId(credentialId));

      if (profile.email) {
        const invitationService = new InvitationService(this.casdoor);
        const alertLink = await invitationService.generateAlertLink(profile.uuid, "passkey-removed");
        const adminMailto = await invitationService.generateAdminMailto(
          profile.display_name ?? "",
          profile.email ?? "",
        );
        await sendEmail({
          template_code: "passkey_removed",
          language_iso: "en-US",
          to: [profile.email],
          variables: {
            display_name: profile.display_name ?? "",
            passkey_label: "",
            alert_link: alertLink,
            admin_mailto: adminMailto,
          },
        });
      }
    } catch (trackingErr) {
      logger.error("Failed to remove passkey from PG:", { tags: ["auth"], error: trackingErr });
    }

    return { success: true };
  }
}
