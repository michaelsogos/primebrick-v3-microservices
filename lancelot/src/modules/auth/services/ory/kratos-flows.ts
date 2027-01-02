/**
 * kratos-flows.ts — the server-side relay of kratos BROWSER flows (E4-W3,
 * iam-casdoor-retirement.md census-closure).
 *
 * WebAuthn and the TOTP enrollment surface live ONLY in kratos browser flows
 * (measured 2027-01-02: the /api variants carry no webauthn nodes at all).
 * The browser flow is nevertheless a pure HTTP contract: a cookie jar, a
 * csrf double-submit, flow-scoped POSTs — the same machinery the hydra dance
 * already orchestrates in ory-login.orchestrator.ts. This module drives it
 * server-side so lancelot stays the single credential mediator (ratified
 * doctrine: no hosted pages, the FE owns the experience).
 *
 * Session transport, measured: the password-verified session_token rides as
 * the `X-Session-Token` header (Bearer works too); the `ory_kratos_session`
 * cookie form is REFUSED for API-minted tokens (401 session_inactive).
 *
 * Everything here is a faithful transplant of the probe choreography
 * (scripts/ory-iam-probe/measure-webauthn-passthrough.mjs) plus the measured
 * node shapes: webauthn_register_trigger / webauthn_login_trigger carry the
 * complete publicKey JSON; the TOTP secret sits in the text node context;
 * lookup secrets regenerate through their own method submit.
 */

import type { OryConfig } from "./ory-config.js";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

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

/** Rehydratable cookie jar — same pattern as the login orchestrator's. */
export type KratosJarState = Array<[string, string]>;

export function makeKratosJar(initial?: KratosJarState) {
  const jar = new Map<string, string>(initial);
  return {
    header: () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; "),
    entries: (): KratosJarState => [...jar.entries()],
    get: (name: string) => jar.get(name),
    harvest(res: Response) {
      for (const sc of res.headers.getSetCookie?.() ?? []) {
        const [pair] = sc.split(";");
        const i = pair.indexOf("=");
        jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
      }
    },
  };
}

export interface KratosFlowNode {
  group?: string;
  type?: string;
  attributes?: {
    name?: string;
    type?: string;
    value?: unknown;
    src?: string;
    text?: { text?: string; context?: Record<string, unknown> };
    id?: string;
  };
  messages?: Array<{ text?: string }>;
}

export interface KratosFlowShape {
  id: string;
  state?: string;
  ui?: { nodes?: KratosFlowNode[]; messages?: Array<{ text?: string }> };
}

export function flowNodes(flow: KratosFlowShape | null | undefined): KratosFlowNode[] {
  return flow?.ui?.nodes ?? [];
}

export function nodeByName(nodes: KratosFlowNode[], name: string): KratosFlowNode | undefined {
  return nodes.find((n) => n.attributes?.name === name);
}

export function csrfOf(nodes: KratosFlowNode[]): string | null {
  const v = nodeByName(nodes, "csrf_token")?.attributes?.value;
  return typeof v === "string" ? v : null;
}

/** The flow-level error texts plus node-level ones — uniform failure reading. */
export function flowErrorTexts(flow: KratosFlowShape | null | undefined): string[] {
  const out: string[] = [];
  for (const m of flow?.ui?.messages ?? []) {
    if (m.text) out.push(m.text);
  }
  for (const n of flow?.ui?.nodes ?? []) {
    for (const m of n.messages ?? []) {
      if (m.text) out.push(m.text);
    }
  }
  return out;
}

// ─── password re-verification → fresh session token ─────────────────────────

/**
 * Re-verify the user's password and return a FRESH kratos session token.
 * Factor management is mechanically session-bound in kratos and lancelot
 * never retains kratos sessions (a retained one would survive the ratifica-A
 * consent revocation by construction) — every sensitive operation re-verifies.
 * Returns null on bad credentials (the caller shapes the uniform error).
 */
export async function reverifyPasswordSession(
  loginId: string,
  password: string,
  cfg: OryConfig,
): Promise<{ session_token: string; identity_id: string | null } | null> {
  const flowRes = await rawFetch(`${cfg.kratos_public_url}/self-service/login/api`, { headers: JSON_HEADERS });
  const flow = (await flowRes.text().then((t) => extJsonParse(t)).catch(() => null)) as { id?: string } | null;
  if (!flow?.id) throw new Error("kratos login flow uncreateable");
  const r = await rawFetch(`${cfg.kratos_public_url}/self-service/login?flow=${flow.id}`, {
    method: "POST",
    headers: POST_JSON,
    body: extJsonStringify({ method: "password", identifier: loginId, password }),
  });
  const b = (await r.text().then((t) => extJsonParse(t)).catch(() => null)) as {
    session_token?: string;
    session?: { identity?: { id?: string } };
  } | null;
  if (r.status !== 200 || !b?.session_token) return null;
  return { session_token: b.session_token, identity_id: b.session?.identity?.id ?? null };
}

// ─── settings flow (enrollment + factor management) ─────────────────────────

export interface OpenedSettingsFlow {
  flow: KratosFlowShape;
  jar: ReturnType<typeof makeKratosJar>;
}

export async function openSettingsFlow(cfg: OryConfig, sessionToken: string): Promise<OpenedSettingsFlow> {
  const jar = makeKratosJar();
  const res = await rawFetch(`${cfg.kratos_public_url}/self-service/settings/browser`, {
    headers: { ...JSON_HEADERS, "X-Session-Token": sessionToken, cookie: jar.header() },
  });
  jar.harvest(res);
  const flow = (await res.text().then((t) => extJsonParse(t)).catch(() => null)) as KratosFlowShape | null;
  if (!flow?.id) throw new Error(`kratos settings flow uncreateable (status ${res.status})`);
  return { flow, jar };
}

/**
 * W3.5-C — substrate-resilient settings-flow open. Measured kratos physics:
 * for an identity that carries ANY second factor, the settings flow demands
 * an aal2 session — and the password re-verification performed at enrollment
 * time mints a fresh AAL1 session by construction (password is a first
 * factor), so riding it alone makes factor management impossible for every
 * MFA-enabled user: enrollment of a passkey after TOTP dies 403 at flow
 * creation, always.
 *
 * The aal2 substrate already exists server-side: the login completion stashes
 * the user's kratos session material (W3.5-A step-up custody — the SAME
 * session elevated aal2, never a new one). This helper prefers that stashed
 * token and falls back to the fresh re-verification session — which stays
 * the correct substrate for factorless users (their first enrollment: aal1
 * is all kratos asks when no second factor exists yet) and the only one
 * available when the stash is cold (brick restart, cache eviction).
 *
 * The returned `session_token` is the WINNING substrate — callers parking
 * flow state must park it, never the fallback, or the finish leg would
 * resume against a session the flow does not belong to.
 */
export async function openSettingsFlowResilient(
  cfg: OryConfig,
  userUuid: string,
  fallbackSessionToken: string,
): Promise<OpenedSettingsFlow & { session_token: string }> {
  const { loadKratosSession } = await import("./kratos-session-stash.js");
  const stashed = await loadKratosSession(userUuid);
  if (stashed?.session_token && stashed.session_token !== fallbackSessionToken) {
    try {
      const opened = await openSettingsFlow(cfg, stashed.session_token);
      return { ...opened, session_token: stashed.session_token };
    } catch {
      // the stashed substrate is stale/insufficient — degrade to the fresh
      // re-verification session exactly like the pre-resilient path did.
    }
  }
  const opened = await openSettingsFlow(cfg, fallbackSessionToken);
  return { ...opened, session_token: fallbackSessionToken };
}

export async function submitSettingsFlow(
  cfg: OryConfig,
  sessionToken: string,
  jar: ReturnType<typeof makeKratosJar>,
  flowId: string,
  body: Record<string, unknown>,
): Promise<{ status: number; flow: KratosFlowShape | null }> {
  const res = await rawFetch(`${cfg.kratos_public_url}/self-service/settings?flow=${flowId}`, {
    method: "POST",
    headers: { ...POST_JSON, "X-Session-Token": sessionToken, cookie: jar.header() },
    body: extJsonStringify(body),
  });
  jar.harvest(res);
  const flow = (await res.text().then((t) => extJsonParse(t)).catch(() => null)) as KratosFlowShape | null;
  return { status: res.status, flow };
}

// ─── login browser flow (passkey signin) ────────────────────────────────────

export interface OpenedLoginFlow {
  flow: KratosFlowShape;
  jar: ReturnType<typeof makeKratosJar>;
}

export async function openLoginBrowserFlow(cfg: OryConfig): Promise<OpenedLoginFlow> {
  const jar = makeKratosJar();
  const res = await rawFetch(`${cfg.kratos_public_url}/self-service/login/browser`, {
    headers: { ...JSON_HEADERS, cookie: jar.header() },
  });
  jar.harvest(res);
  const flow = (await res.text().then((t) => extJsonParse(t)).catch(() => null)) as KratosFlowShape | null;
  if (!flow?.id) throw new Error(`kratos login browser flow uncreateable (status ${res.status})`);
  return { flow, jar };
}

export async function submitLoginBrowserFlow(
  cfg: OryConfig,
  jar: ReturnType<typeof makeKratosJar>,
  flowId: string,
  body: Record<string, unknown>,
): Promise<{ status: number; flow: KratosFlowShape | null; body: unknown }> {
  const res = await rawFetch(`${cfg.kratos_public_url}/self-service/login?flow=${flowId}`, {
    method: "POST",
    headers: { ...POST_JSON, cookie: jar.header() },
    body: extJsonStringify(body),
  });
  jar.harvest(res);
  const parsed = (await res.text().then((t) => extJsonParse(t)).catch(() => null)) as (KratosFlowShape & { session?: unknown }) | null;
  return { status: res.status, flow: parsed, body: parsed };
}

/**
 * Re-fetch a login flow by id — the measured choreography: the identifier
 * submit answers 422 BrowserLocationChangeRequired by design and the flow,
 * re-fetched, carries the webauthn_login_trigger with the challenge inside.
 */
export async function refetchLoginFlow(
  cfg: OryConfig,
  jar: ReturnType<typeof makeKratosJar>,
  flowId: string,
): Promise<KratosFlowShape | null> {
  const res = await rawFetch(`${cfg.kratos_public_url}/self-service/login/flows?id=${encodeURIComponent(flowId)}`, {
    headers: { ...JSON_HEADERS, cookie: jar.header() },
  });
  jar.harvest(res);
  return (await res.text().then((t) => extJsonParse(t)).catch(() => null)) as KratosFlowShape | null;
}

/** whoami against the jar — the browser-flow session rides the cookie. */
export async function whoamiWithJar(
  cfg: OryConfig,
  jar: ReturnType<typeof makeKratosJar>,
): Promise<{ identity_id: string; aal: string; amr: string[] } | null> {
  const res = await rawFetch(`${cfg.kratos_public_url}/sessions/whoami`, {
    headers: { ...JSON_HEADERS, cookie: jar.header() },
  });
  if (res.status !== 200) return null;
  const body = (await res.text().then((t) => extJsonParse(t)).catch(() => null)) as {
    identity?: { id?: string };
    authenticator_assurance_level?: string;
    authentication_methods?: Array<{ method?: string }>;
  } | null;
  if (!body?.identity?.id) return null;
  return {
    identity_id: body.identity.id,
    aal: body.authenticator_assurance_level ?? "aal1",
    amr: (body.authentication_methods ?? []).map((m) => m.method ?? "").filter(Boolean),
  };
}

// ─── aal2 step-up (factor-management ceremonies) ────────────────────────────

/**
 * Upgrade a session to aal2 with the user's second-factor proof — the
 * measured W3.5-A choreography: an aal2 login flow created with
 * `refresh=true` (measured: without it, re-elevation of an already-aal2
 * session dies on session_already_available; with it, fresh proof is demanded
 * every time, uniformly safe on aal1 sessions too). 6 digits mean the
 * authenticator TOTP; anything else is a lookup secret (recovery code — the
 * lost-device path, ratifica A). The session is addressed by bearer token
 * (password logins) or by the session cookie jar (passkey browser-flow
 * sign-ins). Returns true when the session reached aal2.
 */
export async function stepUpSessionToAal2(
  cfg: OryConfig,
  session: { session_token?: string; jar_state?: KratosJarState },
  passcode: string,
): Promise<boolean> {
  const isTotp = /^\d{6}$/.test(passcode);
  const method = isTotp ? "totp" : "lookup_secret";
  const codeField = isTotp ? { totp_code: passcode } : { lookup_secret: passcode };
  const jar = session.jar_state ? makeKratosJar(session.jar_state) : null;
  const sessionHeaders: Record<string, string> = session.session_token
    ? { "X-Session-Token": session.session_token }
    : { cookie: jar!.header() };

  const flowRes = await rawFetch(`${cfg.kratos_public_url}/self-service/login/api?aal=aal2&refresh=true`, {
    headers: { ...JSON_HEADERS, ...sessionHeaders },
  });
  const upFlow = (await flowRes.text().then((t) => extJsonParse(t)).catch(() => null)) as { id?: string } | null;
  if (!upFlow?.id) return false;

  const up = await rawFetch(`${cfg.kratos_public_url}/self-service/login?flow=${upFlow.id}`, {
    method: "POST",
    headers: { ...POST_JSON, ...sessionHeaders },
    body: extJsonStringify({ method, ...codeField }),
  });
  const upBody = (await up.text().then((t) => extJsonParse(t)).catch(() => null)) as {
    session?: { authenticator_assurance_level?: string };
  } | null;
  return up.status === 200 && upBody?.session?.authenticator_assurance_level === "aal2";
}

// ─── measured node extraction helpers ───────────────────────────────────────

/** webauthn_register_trigger / webauthn_login_trigger carry the publicKey JSON string. */
export function extractWebauthnTrigger(nodes: KratosFlowNode[], name: "webauthn_register_trigger" | "webauthn_login_trigger"): { publicKey: Record<string, unknown> } | null {
  const raw = nodeByName(nodes, name)?.attributes?.value;
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = extJsonParse(raw) as { publicKey?: Record<string, unknown> };
    return parsed.publicKey ? { publicKey: parsed.publicKey } : null;
  } catch {
    return null;
  }
}

/** The TOTP enrollment surface: secret text node context + QR data-uri img node. */
export function extractTotpEnrollmentSurface(nodes: KratosFlowNode[]): { secret: string; qr_data_uri: string } | null {
  let secret: string | null = null;
  let qr: string | null = null;
  for (const n of nodes) {
    if (n.group !== "totp") continue;
    const ctx = n.attributes?.text?.context;
    if (ctx && typeof ctx.secret === "string") secret = ctx.secret;
    if (n.type === "img" && typeof n.attributes?.src === "string" && n.attributes.src.startsWith("data:image")) {
      qr = n.attributes.src;
    }
  }
  return secret && qr ? { secret, qr_data_uri: qr } : null;
}

/** lookup secrets after a regenerate submit — the codes node context.secrets list. */
export function extractLookupSecrets(nodes: KratosFlowNode[]): string[] {
  for (const n of nodes) {
    if (n.group !== "lookup_secret") continue;
    const ctx = n.attributes?.text?.context;
    const secrets = ctx?.secrets;
    if (Array.isArray(secrets)) {
      return secrets
        .map((s) => (s && typeof s === "object" ? (s as { context?: { secret?: unknown } }).context?.secret : null))
        .filter((s): s is string => typeof s === "string");
    }
  }
  return [];
}

/** The hex credential ids of the enrolled passkeys — one webauthn_remove node each. */
export function extractWebauthnCredentialIds(nodes: KratosFlowNode[]): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    if (n.attributes?.name === "webauthn_remove") {
      const v = n.attributes?.value;
      if (typeof v === "string" && v) out.push(v);
    }
  }
  return out;
}
