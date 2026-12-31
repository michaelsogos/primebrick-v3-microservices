/**
 * MCP hydra server-side dance — the facade orchestrates hydra on behalf of
 * the external MCP client (iam lane, iam-mcp-facade-migration M3).
 *
 * R-IAM-7 ratified architecture: MCP clients never touch hydra directly.
 * The browser only ever sees our own redirects (consent page, then the
 * client redirect); the hydra chain runs entirely server-side inside the
 * continuation request, exactly like the people-plane login orchestrator —
 * same measured mechanics: cookie jar mandatory (the dance is stateful via
 * hydra cookies), login-accept carries the consenting user's kratos identity
 * as subject, consent-accept injects the audience binding.
 *
 * Difference from the people plane: the facade does not verify credentials —
 * the user already authenticated to the platform and explicitly consented on
 * the consent page. The subject injected here is the identity recorded by
 * the authenticated consent act, never anything the MCP client controls.
 *
 * Audience (R-IAM-7 + R3.5-B): every MCP token is minted resource-bound —
 * the canonical platform audience plus the MCP resource URL. Hydra preserves
 * the binding across refresh within the client allowlist, which registration
 * closes to exactly these two values.
 */

import { randomBytes } from "node:crypto";
import { logger, extJsonParse, extJsonStringify} from "@primebrick/sdk";
import type { OryConfig } from "../../auth/services/ory/ory-config.js";
import { PRIMEBRICK_API_AUDIENCE } from "../../auth/services/machine-profile.service.js";
import { extJsonStringify } from "@primebrick/sdk";

const POST_JSON = { "Content-Type": "application/json", Accept: "application/json" };

/** Minimal cookie jar — the hydra dance is stateful via cookies (measured). */
function makeJar() {
  const entries = new Map<string, string>();
  return {
    header(): string {
      return [...entries.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
    },
    harvest(res: Response): void {
      for (const header of res.headers.getSetCookie()) {
        const [pair] = header.split(";");
        const idx = pair.indexOf("=");
        if (idx > 0) entries.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
      }
    },
  };
}

/**
 * Rewrite a hydra-minted URL onto the configured in-network public endpoint.
 * Hydra mints redirect_to against its issuer origin (the browser-facing one);
 * the server-side channel to hydra is the configured in-network one. Path and
 * query are hydra's truth — untouched. Same semantics as the people-plane
 * orchestrator (measured necessity: the issuer host is unreachable inside
 * the container network).
 */
function ontoHydra(url: string, cfg: OryConfig): string {
  const target = new URL(url);
  const base = new URL(cfg.hydra_public_url);
  target.protocol = base.protocol;
  target.host = base.host;
  return target.toString();
}

async function danceFetch(url: string, opts: RequestInit = {}): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal, redirect: "manual" });
  } finally {
    clearTimeout(t);
  }
}

export interface McpDanceInput {
  client_id: string;
  redirect_uri: string;
  scope: string;
  code_challenge: string;
  /** The consenting user's kratos identity uuid — recorded by the consent act. */
  subject: string;
  /** The MCP resource audience (canonical audience is added by the dance). */
  resource_audience: string;
}

export type McpDanceOutcome =
  | { ok: true; code: string }
  | { ok: false; detail: string };

/**
 * Run the full server-side dance and return the authorization code hydra
 * issued FOR the MCP client. Failure is a chain error — the caller surfaces
 * a controlled OAuth server_error, never a redirect.
 */
export async function runMcpHydraDance(cfg: OryConfig, input: McpDanceInput): Promise<McpDanceOutcome> {
  const jar = makeJar();
  // state minimum length is 8 (hydra platform constraint, measured)
  const state = randomBytes(12).toString("hex");

  // leg 1 — authorize server-side, hold the login challenge pending.
  // PKCE passthrough: the challenge is the MCP client's own — hydra will
  // verify the client's verifier at token exchange, end to end.
  // offline_access joins the REQUESTED scope, not only the granted one:
  // hydra truncates granted scopes to what the authorize request asked for —
  // without it the refresh token never exists (measured: refresh grant 400).
  // The client owns it in its registered scope since registration appends it.
  const requestScope = [...new Set([...input.scope.split(" ").filter((w) => w.length > 0), "offline_access"])].join(" ");
  const authUrl =
    `${cfg.hydra_public_url}/oauth2/auth?client_id=${encodeURIComponent(input.client_id)}` +
    `&redirect_uri=${encodeURIComponent(input.redirect_uri)}&response_type=code` +
    `&scope=${encodeURIComponent(requestScope)}&state=${state}` +
    `&code_challenge=${encodeURIComponent(input.code_challenge)}&code_challenge_method=S256`;
  const authRes = await danceFetch(authUrl, { headers: { cookie: jar.header() } });
  jar.harvest(authRes);
  const loginLoc = authRes.headers.get("location") ?? "";
  let loginChallenge: string | null = null;
  try {
    loginChallenge = new URL(loginLoc, cfg.hydra_public_url).searchParams.get("login_challenge");
  } catch {
    loginChallenge = null;
  }
  if (!loginChallenge) {
    const detail = `no login_challenge at dance start (hydra status ${authRes.status})`;
    logger.warn(detail, { tags: ["mcp"] });
    return { ok: false, detail };
  }

  // leg 2 — login-accept: the subject is the consenting user's identity,
  // truthful acr/amr of a platform-authenticated session.
  const accept = await danceFetch(
    `${cfg.hydra_admin_url}/oauth2/auth/requests/login/accept?login_challenge=${encodeURIComponent(loginChallenge)}`,
    {
      method: "PUT",
      headers: POST_JSON,
      body: extJsonStringify({
        subject: input.subject,
        remember: false,
        acr: "urn:primebrick:aal1",
        amr: ["pwd"],
      }),
    },
  );
  const acceptBody = (await accept.text().then((t) => extJsonParse(t)).catch(() => null)) as { redirect_to?: string } | null;
  if (!acceptBody?.redirect_to) {
    return { ok: false, detail: `login-accept failed (hydra status ${accept.status})` };
  }

  // leg 3 — follow the chain: consent challenge, then accept with the
  // audience binding. The granted scope carries offline_access so the
  // refresh token exists (the facade contract always issued one).
  const r2 = await danceFetch(ontoHydra(acceptBody.redirect_to, cfg), { headers: { cookie: jar.header() } });
  jar.harvest(r2);
  const loc2 = r2.headers.get("location") ?? "";
  let codeUrl: string | null = null;
  let consentChallenge: string | null = null;
  try {
    const u = new URL(loc2, cfg.hydra_public_url);
    if (u.searchParams.get("code")) codeUrl = loc2;
    consentChallenge = u.searchParams.get("consent_challenge");
  } catch {
    consentChallenge = null;
  }

  if (consentChallenge) {
    const grantScope = [...new Set([...input.scope.split(" ").filter((s) => s.length > 0), "offline_access"])];
    const ca = await danceFetch(
      `${cfg.hydra_admin_url}/oauth2/auth/requests/consent/accept?consent_challenge=${encodeURIComponent(consentChallenge)}`,
      {
        method: "PUT",
        headers: POST_JSON,
        body: extJsonStringify({
          grant_scope: grantScope,
          grant_access_token_audience: [PRIMEBRICK_API_AUDIENCE, input.resource_audience],
          remember: false,
          session: { access_token: { acr: "urn:primebrick:aal1", amr: ["pwd"] }, id_token: {} },
        }),
      },
    );
    const caBody = (await ca.text().then((t) => extJsonParse(t)).catch(() => null)) as { redirect_to?: string } | null;
    if (!caBody?.redirect_to) {
      return { ok: false, detail: `consent-accept failed (hydra status ${ca.status})` };
    }
    const r3 = await danceFetch(ontoHydra(caBody.redirect_to, cfg), { headers: { cookie: jar.header() } });
    jar.harvest(r3);
    const loc3 = r3.headers.get("location") ?? "";
    try {
      if (new URL(loc3, cfg.hydra_public_url).searchParams.get("code")) codeUrl = loc3;
    } catch {
      /* no code here */
    }
  }

  if (!codeUrl) {
    return { ok: false, detail: "no authorization code at the end of the dance" };
  }
  return { ok: true, code: new URL(codeUrl, cfg.hydra_public_url).searchParams.get("code")! };
}
