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

export interface OryTokenSet {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  id_token?: string;
}

export type OryChainOutcome =
  | {
      ok: true;
      tokens: OryTokenSet;
      identity_id: string;
      aal: string;
      amr: string[];
    }
  | {
      ok: false;
      reason: "bad_credentials" | "stepup_mandated" | "chain_error";
      detail?: string;
    };

// ---- server-side cookie jar for the hydra dance (probe-proven pattern) ----
// the state hydra expects a browser to carry, held in orchestrator memory for
// the duration of ONE login operation.
function makeJar() {
  const jar = new Map<string, string>();
  return {
    header: () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; "),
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
  const flow = (await flowRes.json().catch(() => null)) as { id?: string } | null;
  if (!flow?.id) return { status: 502, body: { error: "kratos login flow uncreateable" } };
  const r = await rawFetch(`${cfg.kratos_public_url}/self-service/login?flow=${flow.id}`, {
    method: "POST",
    headers: POST_JSON,
    body: JSON.stringify({ method: "password", identifier, password }),
  });
  const b = await r.json().catch(() => null);
  return { status: r.status, body: b };
}

/**
 * The continuous login chain. `loginId` is the org-scoped composite
 * (`{org}:{username}`) — the credential identifier kratos verifies.
 */
export async function oryPasswordLoginChain(
  loginId: string,
  password: string,
  cfg: OryConfig,
): Promise<OryChainOutcome> {
  const jar = makeJar();

  // leg 1 — hydra dance starts: authorize server-side, hold login_challenge pending.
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
  if (!loginChallenge) {
    return { ok: false, reason: "chain_error", detail: `no-login-challenge (hydra status ${authRes.status})` };
  }

  const rejectChallenge = async (reason: string): Promise<void> => {
    try {
      await rawFetch(
        `${cfg.hydra_admin_url}/oauth2/auth/requests/login/reject?login_challenge=${loginChallenge}`,
        { method: "PUT", headers: POST_JSON, body: JSON.stringify({ error: "access_denied", error_description: reason }) },
      );
    } catch {
      // best-effort disposal — an orphan challenge expires on hydra's own ttl
    }
  };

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
  let identityId: string | null = verify.body.session?.identity?.id ?? null;
  let aal: string = verify.body.session?.authenticator_assurance_level ?? "aal1";
  let amr: string[] = verify.body.session?.authentication_methods?.map((m: any) => m.method) ?? [];

  // leg 3 — FLOW-DRIVEN inspection (measured machinery): the aal2 flow created
  // with this session token IS the truthful answer to "what can this session
  // step up with" — password-only identities get zero second-factor node groups.
  const upFlowRes = await rawFetch(`${cfg.kratos_public_url}/self-service/login/api?aal=aal2`, {
    headers: { ...JSON_HEADERS, "X-Session-Token": sessionToken },
  });
  const upFlow = (await upFlowRes.json().catch(() => null)) as any;
  if (!upFlow?.id) {
    await rejectChallenge("inspection impossible");
    return { ok: false, reason: "chain_error", detail: "factor inspection flow uncreateable" };
  }
  const methods = [...new Set((upFlow.ui?.nodes ?? []).map((n: any) => n.group))].filter((g) =>
    ["totp", "webauthn", "lookup_secret"].includes(g as string),
  );
  if (methods.length > 0) {
    // E2.1 boundary — the step-up choreography lands in E2.2. The challenge is
    // rejected cleanly: no tokens exist for an incomplete authentication.
    await rejectChallenge("step-up mandated, not yet implemented");
    return { ok: false, reason: "stepup_mandated" };
  }
  if (!identityId) {
    await rejectChallenge("subject resolution impossible");
    return { ok: false, reason: "chain_error", detail: "kratos verified but carried no identity" };
  }

  // leg 5 — ONLY NOW hydra is told "authenticated": the kratos-verified subject
  // with the truthful assurance values of THIS authentication.
  const accept = await rawFetch(
    `${cfg.hydra_admin_url}/oauth2/auth/requests/login/accept?login_challenge=${loginChallenge}`,
    {
      method: "PUT",
      headers: POST_JSON,
      body: JSON.stringify({ subject: identityId, remember: false, acr: `urn:primebrick:${aal}`, amr }),
    },
  );
  const acceptBody = (await accept.json().catch(() => null)) as { redirect_to?: string } | null;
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
        body: JSON.stringify({
          grant_scope: ["openid", "offline_access"],
          remember: false,
          session: { access_token: { acr: `urn:primebrick:${aal}`, amr }, id_token: {} },
        }),
      },
    );
    const caBody = (await ca.json().catch(() => null)) as { redirect_to?: string } | null;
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
  const tokens = (await tokRes.json().catch(() => null)) as any;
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
 * Introspect an access token at the hydra admin endpoint — the browser-plane
 * validation primitive ratified by the edge contract (live introspection:
 * user revocation must bite instantly). Dev-topology validation path in
 * lancelot until the frontier lands (E3) — ledgered 2026-12-29.
 */
export async function oryIntrospect(
  token: string,
  cfg: OryConfig,
): Promise<{ active: boolean; sub?: string; scope?: string; exp?: number } | null> {
  try {
    const r = await rawFetch(`${cfg.hydra_admin_url}/oauth2/introspect`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
    });
    return (await r.json().catch(() => null)) as any;
  } catch {
    return null;
  }
}
