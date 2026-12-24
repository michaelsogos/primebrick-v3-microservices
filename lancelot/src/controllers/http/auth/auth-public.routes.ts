/**
 * auth-public factory routes — S2 cheap-reads slice
 * (security-auth-bruteforce-hardening plan, Part B).
 *
 * RpcRoute declarations for the migrated pre-auth GET surface. Every route
 * is `auth: "public"`; traffic keying is explicitly `ip_only` (these are
 * intrinsically identity-less cheap reads — the visible allowlist form of
 * DN2) except health, which carries the probe-class exemption with its
 * ratified visible reason. The credentialed core (login/refresh/webauthn/
 * mfa) joins this table in slice S3.
 *
 * Behavior preservation: handlers call the SAME domain services the legacy
 * routers used and serialize with the adapter's `sendJson` (exact Express
 * content-type). Errors thrown here propagate through the adapter to the
 * BE `errorHandler` — the same RFC7807 pipeline as pre-migration.
 */

import {
  etagMatches,
  CACHE_HEADERS,
  CACHE_CONTROL_CACHED,
  isSupportedLanguage,
  type RpcRoute,
  type CacheEntry,
  type I18nDict, extJsonStringify } from "@primebrick/sdk";
import { getAuthConfig } from "../../../modules/auth/config.js";
import { SystemService } from "../../../modules/system/system.service.js";
import { TranslationsService } from "../../../modules/system/translations.service.js";
import { healthPayload } from "../../../modules/system/health.service.js";
import { ValidationError } from "../../../http/api-errors.js";
import { sendJson } from "../../../http/sdk-route-adapter.js";

const IP_ONLY = { class: "auth-public", ip_only: true } as const;

export const authPublicRoutes: RpcRoute[] = [
  {
    method: "GET",
    path: "/api/v1/auth/config",
    auth: "public",
    traffic: { ...IP_ONLY },
    handler: async ({ res }) => {
      const cfg = getAuthConfig();
      sendJson(res, {
        enable_webauthn: cfg.enable_webauthn,
        passkey_required: cfg.passkey_required,
        enable_mfa: cfg.enable_mfa,
      });
    },
  },
  {
    method: "GET",
    path: "/api/v1/system/password-policy",
    auth: "public",
    traffic: { ...IP_ONLY },
    handler: async ({ res }) => {
      sendJson(res, await new SystemService().getPasswordPolicy());
    },
  },
  {
    method: "GET",
    path: "/api/v1/system/translations/public/:language",
    auth: "public",
    traffic: { ...IP_ONLY },
    handler: async ({ res, params, req }) => {
      const language = params.language as string;
      // Same validation the legacy transport applied (BCP 47 shape +
      // supported-language membership) — same error, same RFC7807 body.
      if (
        typeof language !== "string" ||
        language.length < 2 ||
        language.length > 10 ||
        !/^[a-z]{2}-[A-Z]{2}$/.test(language) ||
        !isSupportedLanguage(language)
      ) {
        throw new ValidationError("Invalid language code", { internal_code: "VALIDATION_ERROR" });
      }
      const entry = (await new TranslationsService().getI18nDict("app", language)) as CacheEntry<I18nDict>;
      // Designed cache contract — exact replica of the legacy etagMiddleware:
      // matching If-None-Match → 304 empty; otherwise strong etag +
      // X-PB-Cached + Cache-Control on the 200.
      const ifNoneMatch = req.headers[CACHE_HEADERS.IF_NONE_MATCH.toLowerCase()] as string | undefined;
      res.setHeader(CACHE_HEADERS.ETAG, entry.etag);
      res.setHeader(CACHE_HEADERS.PB_CACHED, "true");
      res.setHeader("Cache-Control", CACHE_CONTROL_CACHED);
      if (ifNoneMatch && etagMatches(ifNoneMatch, entry.etag)) {
        res.writeHead(304);
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(extJsonStringify(entry.data));
    },
  },
  {
    method: "GET",
    path: "/api/v1/health",
    auth: "public",
    traffic: {
      class: "exempt",
      exempt_reason:
        "probe — orchestrator polling (k8s/compose healthcheck), machine-consumed, no business cost",
    },
    handler: async ({ res }) => {
      const payload = await healthPayload();
      sendJson(res, payload, payload.ok ? 200 : 503);
    },
  },
];
