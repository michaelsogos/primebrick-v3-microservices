/**
 * ory-login.orchestrator.ts — the server-side orchestrated login chain (E2.1).
 *
 * Byte-faithful production transplant of the measured probe choreography
 * (scripts/ory-iam-probe/login-chain.spec.mjs — 12/12 green, then 13/13):
 * one continuous operation where the hydra dance starts at initiation
 * (login_challenge held pending), kratos verifies the password, factors are
 * inspected through the flow-driven machinery, and hydra is told
 * "authenticated" ONLY after the complete mandated authentication — or the
 * challenge is rejected and the OIDC transaction dies.
 *
 * E2.1 boundary (ledgered): when the inspection mandates a second factor the
 * chain aborts with `stepup_mandated` — the caller surfaces the explicit
 * boundary error. The step-up itself is E2.2 territory.
 *
 * In-network adaptation vs the probe: hydra's `redirect_to` URLs are minted
 * against its configured issuer origin — which is a claim string, never
 * resolved inside the network (edge-contract ledger 2026-12-29: browser-plane
 * validation is introspection, nobody discovers the issuer). The orchestrator
 * follows redirects by rewriting the origin onto the configured in-network
 * hydra public endpoint — the same machinery is identity-neutral in production
 * where the issuer DNS is universally resolvable.
 */

import { randomBytes } from "node:crypto";
import type { OryConfig } from "./ory-config.js";
import { PRIMEBRICK_API_AUDIENCE } from "../machine-profile.service.js";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

export interface OryTokenSet {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  id_token?: string;
}

/** Serializable hydra-dance cookie jar state — Map entries as pairs. */
export type OryJarState = Array<[string, string]>;

/**
 * The paused-chain state parked server-side when the factor inspection
 * mandates a step-up (E2.2). Everything needed to resume the dance after the
 * user presents the second factor — the hydra login challenge stays pending
 * on hydra's own ttl, the kratos aal1 session token drives the step-up.
 */
export interface OryPendingStepUp {
  login_challenge: string;
  session_token: string;
  jar: OryJarState;
  methods: string[];
}

export type OryChainOutcome =
  | {
      ok: true;
      tokens: OryTokenSet;
      identity_id: string;
      aal: string;
      amr: string[];
      // W3.5-A — the kratos session material threaded to the login-success
      // tail: the step-up stash (server-side custody, never browser-bound).
      kratos_session_token?: string;
      kratos_session_expires_at?: string;
    }
  | {
      ok: false;
      reason: "bad_credentials" | "chain_error";
      detail?: string;
    }
  | {
      ok: false;
      reason: "stepup_mandated";
      pending: OryPendingStepUp;
    };

export type OryStepUpOutcome =
  | {
      ok: true;
      tokens: OryTokenSet;
      identity_id: string;
      aal: string;
      amr: string[];
      kratos_session_token?: string;
      kratos_session_expires_at?: string;
    }
  | {
      ok: false;
      reason: "bad_code" | "chain_error";
      detail?: string;
    };

// ---- server-side cookie jar for the hydra dance (probe-proven pattern) ----
// the state hydra expects a browser to carry, held in orchestrator memory for
// the duration of ONE login operation. Rehydratable: a paused chain resumes
// with the jar state parked at pause time.
export function makeJar(initial?: OryJarState) {
  const jar = new Map<string, string>(initial);
  return {
    header: () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; "),
    entries: (): OryJarState => [...jar.entries()],
    harvest(res: Response) {
      for (const sc of res.headers.getSetCookie?.() ?? []) {
        const [pair] = sc.split(";");
        const i = pair.indexOf("=");
        jar.set(pair.slice(0, i), pair.slice(i + 1));
      }
    },
  };
}

const JSON_HEADERS = { Accept: "application/json" };
const POST_JSON = { "Content-Type": "application/json", Accept: "application/json" };

async function rawFetch(url: string, opts: RequestInit = {}): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal, redirect: "manual" });
  } finally {
    clearTimeout(t);
  }
}

/**
 * Rewrite a hydra-minted URL onto the configured in-network public endpoint.
 * Hydra mints redirect_to against its issuer origin; the orchestrator's channel
 * to hydra is the configured one. Path and query are hydra's truth — untouched.
 */
function ontoHydra(url: string, cfg: OryConfig): string {
  const target = new URL(url);
  const base = new URL(cfg.hydra_public_url);
  target.protocol = base.protocol;
  target.host = base.host;
  return target.toString();
}

async function kratosPasswordLogin(
  identifier: string,
  password: string,
  cfg: OryConfig,
): Promise<{ status: number; body: any }> {
  const flowRes = await rawFetch(`${cfg.kratos_public_url}/self-service/login/api`, { headers: JSON_HEADERS });
  const flow = (await flowRes.text().then((t) => extJsonParse(t)).catch(() => null)) as { id?: string } | null;
  if (!flow?.id) return { status: 502, body: { error: "kratos login flow uncreateable" } };
  const r = await rawFetch(`${cfg.kratos_public_url}/self-service/login?flow=${flow.id}`, {
    method: "POST",
    headers: POST_JSON,
    body: extJsonStringify({ method: "password", identifier, password }),
  });
  const b = await r.text().then((t) => extJsonParse(t)).catch(() => null);
  return { status: r.status, body: b };
}

/**
 * leg 1 of the measured chain, extracted for reuse (E4-W3 passkey signin):
 * the hydra dance starts — authorize server-side, hold the login_challenge
 * pending. The caller drives verification however the factor requires and
 * then calls completeHydraDance (or rejectChallenge on failure).
 */
export async function beginHydraLoginDance(cfg: OryConfig): Promise<{
  jar: ReturnType<typeof makeJar>;
  loginChallenge: string;
  rejectChallenge: (reason: string) => Promise<void>;
} | null> {
  const jar = makeJar();
  // state minimum length is 8 (hydra platform constraint, measured in probes).
  const state = randomBytes(12).toString("hex");
  const authUrl =
    `${cfg.hydra_public_url}/oauth2/auth?client_id=${encodeURIComponent(cfg.login_client_id)}` +
    `&redirect_uri=${encodeURIComponent(cfg.login_redirect_uri)}&response_type=code` +
    `&scope=${encodeURIComponent("openid offline_access")}&state=${state}`;
  const authRes = await rawFetch(authUrl, { headers: { cookie: jar.header() } });
  jar.harvest(authRes);
  const loginLoc = authRes.headers.get("location") ?? "";
  let loginChallenge: string | null = null;
  try {
    loginChallenge = new URL(loginLoc, cfg.hydra_public_url).searchParams.get("login_challenge");
  } catch {
    loginChallenge = null;
  }
  if (!loginChallenge) return null;

  const rejectChallenge = async (reason: string): Promise<void> => {
    try {
      await rawFetch(
        `${cfg.hydra_admin_url}/oauth2/auth/requests/login/reject?login_challenge=${loginChallenge}`,
        { method: "PUT", headers: POST_JSON, body: extJsonStringify({ error: "access_denied", error_description: reason }) },
      );
    } catch {
      // best-effort disposal — an orphan challenge expires on hydra's own ttl
    }
  };

  return { jar, loginChallenge, rejectChallenge };
}

/**
 * The continuous login chain. `loginId` is the org-scoped composite
 * (`{org}:{username}`) — the credential identifier kratos verifies.
 *
 * `stepup` carries the deployment policy posture per method plane (W3.5-B):
 * when a plane is `off` the method does not exist in this deployment — the
 * factor inspection filters it out and the chain completes at aal1 even for
 * identities that enrolled it while the posture allowed. Defaults preserve
 * the pre-policy behavior (every plane enabled).
 */
export async function oryPasswordLoginChain(
  loginId: string,
  password: string,
  cfg: OryConfig,
  stepup: { mfa_enabled?: boolean; passkey_enabled?: boolean } = {},
): Promise<OryChainOutcome> {
  const mfaStepUp = stepup.mfa_enabled !== false;
  const passkeyStepUp = stepup.passkey_enabled !== false;
  const dance = await beginHydraLoginDance(cfg);
  if (!dance) {
    return { ok: false, reason: "chain_error", detail: "no-login-challenge (hydra authorize failed)" };
  }
  const { jar, loginChallenge, rejectChallenge } = dance;

  // leg 2 — kratos verifies the password
  let verify: { status: number; body: any };
  try {
    verify = await kratosPasswordLogin(loginId, password, cfg);
  } catch (e) {
    await rejectChallenge("verification transport failure");
    return { ok: false, reason: "chain_error", detail: `kratos unreachable: ${e}` };
  }
  if (verify.status !== 200 || !verify.body?.session_token) {
    await rejectChallenge("bad credentials");
    return { ok: false, reason: "bad_credentials" };
  }
  const sessionToken = verify.body.session_token as string;
  const sessionExpiresAt = verify.body.session?.expires_at as string | undefined;
  let identityId: string | null = verify.body.session?.identity?.id ?? null;
  let aal: string = verify.body.session?.authenticator_assurance_level ?? "aal1";
  let amr: string[] = verify.body.session?.authentication_methods?.map((m: any) => m.method) ?? [];

  // leg 3 — FLOW-DRIVEN inspection (measured machinery): the aal2 flow created
  // with this session token IS the truthful answer to "what can this session
  // step up with" — password-only identities get zero second-factor node groups.
  const upFlowRes = await rawFetch(`${cfg.kratos_public_url}/self-service/login/api?aal=aal2`, {
    headers: { ...JSON_HEADERS, "X-Session-Token": sessionToken },
  });
  const upFlow = (await upFlowRes.text().then((t) => extJsonParse(t)).catch(() => null)) as any;
  if (!upFlow?.id) {
    await rejectChallenge("inspection impossible");
    return { ok: false, reason: "chain_error", detail: "factor inspection flow uncreateable" };
  }
  const methods = [...new Set((upFlow.ui?.nodes ?? []).map((n: any) => n.group))].filter((g) => {
    if (g === "totp" || g === "lookup_secret") return mfaStepUp;
    if (g === "webauthn") return passkeyStepUp;
    return false;
  });
  if (methods.length > 0) {
    // E2.2 — the chain PAUSES: the login challenge is NOT rejected, it stays
    // pending on hydra's own ttl while the user presents the second factor.
    // The caller parks this state and emits the mfa_required contract; the
    // dance resumes in oryTotpStepUpChain when the verify arrives.
    return {
      ok: false,
      reason: "stepup_mandated",
      pending: {
        login_challenge: loginChallenge,
        session_token: sessionToken,
        jar: jar.entries(),
        methods: methods as string[],
      },
    };
  }
  if (!identityId) {
    // Measured 2027-01-01 (auth-policy-matrix probes): for identities with an
    // enrolled second factor kratos answers the password-only step with a
    // PARTIAL session — session_token present but session.identity null and
    // whoami refusing it (403): the session only becomes whole after the aal2
    // completion this path deliberately skips. When the deployment policy
    // filters the step-up away (W3.5-B off plane) the chain completes at aal1
    // and the subject must be resolved explicitly. The sound resolution is the
    // admin lookup by credential identifier: kratos verified the password FOR
    // this very identifier, so the binding is exactly the verification event
    // itself — neither weaker nor stronger than the session-carried subject.
    // cfg.kratos_admin_url already carries the `/admin` prefix (measured live
    // config: http://kratos:4434/admin) — paths append WITHOUT it, exactly
    // like the canonical kratosAdmin helper (`/identities` shape).
    const lookup = await rawFetch(
      `${cfg.kratos_admin_url}/identities?credentials_identifier=${encodeURIComponent(loginId)}`,
      { headers: JSON_HEADERS },
    );
    const found = (await lookup.text().then((t) => extJsonParse(t)).catch(() => null)) as any;
    if (Array.isArray(found) && found.length === 1) identityId = found[0]?.id ?? null;
  }
  if (!identityId) {
    await rejectChallenge("subject resolution impossible");
    return { ok: false, reason: "chain_error", detail: "kratos verified but carried no identity" };
  }

  const directDone = await completeHydraDance(cfg, loginChallenge, jar, identityId, aal, amr);
  if (!directDone.ok) return directDone;
  return { ...directDone, kratos_session_token: sessionToken, kratos_session_expires_at: sessionExpiresAt };
}

/**
 * The dance tail — legs 5-7 of the measured chain: ONLY NOW hydra is told
 * "authenticated" (accept with the kratos-verified subject and the truthful
 * assurance values), consent, code harvest, token exchange. Shared by the
 * continuous password-only chain and the resumed step-up chain (E2.2): the
 * truth carried is the FINAL authentication state, whenever it completed.
 */
export async function completeHydraDance(
  cfg: OryConfig,
  loginChallenge: string,
  jar: ReturnType<typeof makeJar>,
  identityId: string,
  aal: string,
  amr: string[],
): Promise<
  | { ok: true; tokens: OryTokenSet; identity_id: string; aal: string; amr: string[] }
  | { ok: false; reason: "chain_error"; detail?: string }
> {
  // leg 5 — accept with the kratos-verified subject and truthful assurance
  const accept = await rawFetch(
    `${cfg.hydra_admin_url}/oauth2/auth/requests/login/accept?login_challenge=${loginChallenge}`,
    {
      method: "PUT",
      headers: POST_JSON,
      body: extJsonStringify({ subject: identityId, remember: false, acr: `urn:primebrick:${aal}`, amr }),
    },
  );
  const acceptBody = (await accept.text().then((t) => extJsonParse(t)).catch(() => null)) as { redirect_to?: string } | null;
  if (!acceptBody?.redirect_to) {
    return { ok: false, reason: "chain_error", detail: `login-accept failed (hydra status ${accept.status})` };
  }

  // leg 6 — follow redirect, accept consent, harvest the code
  const r2 = await rawFetch(ontoHydra(acceptBody.redirect_to, cfg), { headers: { cookie: jar.header() } });
  jar.harvest(r2);
  const loc = r2.headers.get("location") ?? "";
  let codeUrl: string | null = null;
  try {
    if (new URL(loc, cfg.hydra_public_url).searchParams.get("code")) codeUrl = loc;
  } catch {
    /* not a url — fall through to consent */
  }
  let consentChallenge: string | null = null;
  try {
    consentChallenge = new URL(loc, cfg.hydra_public_url).searchParams.get("consent_challenge");
  } catch {
    consentChallenge = null;
  }
  if (consentChallenge) {
    const ca = await rawFetch(
      `${cfg.hydra_admin_url}/oauth2/auth/requests/consent/accept?consent_challenge=${consentChallenge}`,
      {
        method: "PUT",
        headers: POST_JSON,
        body: extJsonStringify({
          grant_scope: ["openid", "offline_access"],
          // R3.5-B — the people plane is resource-bound at emission: every
          // browser-login token carries the canonical PrimeBrick audience,
          // transparently (the user never consents to it — it is the
          // platform's own resource). The mechanism is the one R-IAM-7
          // ratified for the facade; hydra preserves the binding across
          // refresh as long as the client allowlist admits it (seeded).
          grant_access_token_audience: [PRIMEBRICK_API_AUDIENCE],
          remember: false,
          session: { access_token: { acr: `urn:primebrick:${aal}`, amr }, id_token: {} },
        }),
      },
    );
    const caBody = (await ca.text().then((t) => extJsonParse(t)).catch(() => null)) as { redirect_to?: string } | null;
    if (caBody?.redirect_to) {
      const r3 = await rawFetch(ontoHydra(caBody.redirect_to, cfg), { headers: { cookie: jar.header() } });
      jar.harvest(r3);
      const loc3 = r3.headers.get("location") ?? "";
      try {
        if (new URL(loc3, cfg.hydra_public_url).searchParams.get("code")) codeUrl = loc3;
      } catch {
        /* no code here */
      }
    }
  }
  if (!codeUrl) {
    return { ok: false, reason: "chain_error", detail: "no authorization code at the end of the dance" };
  }

  // leg 7 — exchange the code: the tokens are the end of the chain
  const code = new URL(codeUrl, cfg.hydra_public_url).searchParams.get("code")!;
  const tokRes = await rawFetch(`${cfg.hydra_public_url}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: cfg.login_redirect_uri,
      client_id: cfg.login_client_id,
      client_secret: cfg.login_client_secret,
    }),
  });
  const tokens = (await tokRes.text().then((t) => extJsonParse(t)).catch(() => null)) as any;
  if (!tokens?.access_token) {
    return { ok: false, reason: "chain_error", detail: `token exchange failed (hydra status ${tokRes.status})` };
  }

  return {
    ok: true,
    tokens: {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_in: Number(tokens.expires_in),
      id_token: tokens.id_token,
    },
    identity_id: identityId,
    aal,
    amr,
  };
}

/**
 * The step-up leg (E2.2) — the user has presented a TOTP code. The aal2 flow
 * is recreated FRESH per attempt with the parked aal1 session token: this
 * sidesteps both kratos flow expiry and any flow-consumption semantics of a
 * failed submit — each attempt is independent, user mistypes cost nothing.
 * On success the SAME session is upgraded aal2 (measured: never a new one)
 * and the parked hydra dance resumes with the truthful final assurance.
 *
 * `bad_code` covers every kratos-side refusal of the submitted code — the
 * caller never consumes the parked state for it, the user may retry within
 * the challenge ttl.
 */
export async function oryTotpStepUpChain(
  pending: OryPendingStepUp,
  code: string,
  cfg: OryConfig,
): Promise<OryStepUpOutcome> {
  const upFlowRes = await rawFetch(`${cfg.kratos_public_url}/self-service/login/api?aal=aal2`, {
    headers: { ...JSON_HEADERS, "X-Session-Token": pending.session_token },
  });
  const upFlow = (await upFlowRes.text().then((t) => extJsonParse(t)).catch(() => null)) as any;
  if (!upFlow?.id) {
    return { ok: false, reason: "chain_error", detail: "aal2 flow uncreateable at verify time" };
  }
  // W3.5-A — shape-driven dispatch, same rule as the internal step-up: 6
  // digits mean the authenticator TOTP; anything else is a lookup secret
  // (recovery code — the lost-device path). The wire carries one field, the
  // user never chooses a method: the code IS the method.
  const isTotp = /^\d{6}$/.test(code);
  const up = await rawFetch(`${cfg.kratos_public_url}/self-service/login?flow=${upFlow.id}`, {
    method: "POST",
    headers: { ...POST_JSON, "X-Session-Token": pending.session_token },
    body: extJsonStringify(isTotp ? { method: "totp", totp_code: code } : { method: "lookup_secret", lookup_secret: code }),
  });
  const upBody = (await up.text().then((t) => extJsonParse(t)).catch(() => null)) as any;
  if (up.status !== 200 || upBody?.session?.authenticator_assurance_level !== "aal2") {
    return { ok: false, reason: "bad_code", detail: `kratos step-up refused (status ${up.status})` };
  }
  const aal = upBody.session.authenticator_assurance_level as string;
  const amr = (upBody.session.authentication_methods?.map((m: any) => m.method) ?? []) as string[];
  const identityId = upBody.session?.identity?.id as string | undefined;
  if (!identityId) {
    return { ok: false, reason: "chain_error", detail: "aal2 completion carried no identity" };
  }
  const jar = makeJar(pending.jar);
  const done = await completeHydraDance(cfg, pending.login_challenge, jar, identityId, aal, amr);
  if (!done.ok) return done;
  const elevatedExpiresAt = upBody.session?.expires_at as string | undefined;
  return { ...done, kratos_session_token: pending.session_token, kratos_session_expires_at: elevatedExpiresAt };
}

/**
 * Introspect an access token at the hydra admin endpoint — the browser-plane
 * validation primitive ratified by the edge contract (live introspection:
 * user revocation must bite instantly). Dev-topology validation path in
 * lancelot until the frontier lands (E3) — ledgered 2026-12-29.
 */
export async function oryIntrospect(
  token: string,
  cfg: OryConfig,
): Promise<{ active: boolean; sub?: string; client_id?: string; aud?: string[]; scope?: string; exp?: number } | null> {
  try {
    const r = await rawFetch(`${cfg.hydra_admin_url}/oauth2/introspect`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
    });
    return (await r.text().then((t) => extJsonParse(t)).catch(() => null)) as any;
  } catch {
    return null;
  }
}

/**
 * The refresh grant leg (E2.3) — exchange a refresh token at the hydra
 * token endpoint with the login client's credentials. Measured rotation
 * semantics (plan :654-665): the response carries a NEW refresh token,
 * the presented one dies, the predecessor access token dies. A rotated-out
 * or revoked token answers invalid_grant — uniform refusal, never a hint
 * about WHY (reuse detection is hydra's silent detonation, not our copy).
 */
export async function oryRefreshGrant(
  refreshToken: string,
  cfg: OryConfig,
): Promise<
  | { ok: true; tokens: OryTokenSet }
  | { ok: false; reason: "invalid_grant" | "chain_error"; detail?: string }
> {
  const res = await rawFetch(`${cfg.hydra_public_url}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: cfg.login_client_id,
      client_secret: cfg.login_client_secret,
    }),
  });
  const body = (await res.text().then((t) => extJsonParse(t)).catch(() => null)) as any;
  if (!body?.access_token) {
    if (body?.error === "invalid_grant") {
      return { ok: false, reason: "invalid_grant", detail: body?.error_description ?? "grant refused" };
    }
    return { ok: false, reason: "chain_error", detail: `refresh grant failed (hydra status ${res.status})` };
  }
  return {
    ok: true,
    tokens: {
      access_token: body.access_token,
      refresh_token: body.refresh_token,
      expires_in: Number(body.expires_in),
      id_token: body.id_token,
    },
  };
}

/**
 * Revoke a token at hydra (RFC 7009). MEASURED symmetric cascade
 * (revoke-semantics probe 2026-12-29, ledgered): presenting EITHER the
 * access or the refresh token of a grant kills the whole grant — both
 * sides die. This is what makes instant logout complete with only the
 * access cookie in hand: the path-scoped pb_rt never reaches /auth/logout,
 * and never needs to. Best-effort semantics — the caller decides whether
 * a refusal is fatal (never is, for logout: the user must always be able
 * to leave; a revocation failure is logged loudly instead).
 */
export async function oryRevokeToken(token: string, cfg: OryConfig): Promise<boolean> {
  try {
    const res = await rawFetch(`${cfg.hydra_public_url}/oauth2/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token,
        client_id: cfg.login_client_id,
        client_secret: cfg.login_client_secret,
      }),
    });
    // RFC 7009: 200 even for unknown/invalid tokens — anything 2xx is success
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}
