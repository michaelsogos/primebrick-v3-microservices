/**
 * Generic proxy router — mounts /svc/:serviceCode/* and forwards to microservices.
 *
 * All proxied routes require AUTHENTICATED_USER (the microservice enforces
 * specific permissions via RBAC).
 */

import { Router } from "express";
import { rbacHandler } from "../../modules/auth/rbac.middleware.js";
import { Permission } from "@primebrick/sdk";
import { proxyRequest } from "../../modules/proxy/proxy-service.js";

export function proxyRouter(): Router {
  const router = Router();

  // S3-compatible endpoint — self-authenticating traffic class. Ratified
  // security model (2026-12-15): internal-perimeter consumers ONLY (VNET/VPN
  // in production — internet exposure of private S3 is illegal by design).
  // M2M machines carry no platform session: the SigV4 credential IS the
  // authentication, verified fail-closed service-side — a missing or invalid
  // signature yields the service's own 403, never data. The wall requiring
  // a session here would kill the ratified feature by construction. The
  // request is marked so the proxy forwards the signed material verbatim
  // (authorization/host/x-amz-*) — signature verification depends on it.
  // Mounted BEFORE the sessioned wildcard: express matches in order.
  router.all(
    "/svc/:serviceCode/s3*",
    (req, _res, next) => {
      (req as unknown as Record<string, unknown>).selfAuthenticating = true;
      next();
    },
    proxyRequest,
  );

  // Capability traffic class (S-SHARE, ratifica F3): the ticket/token-gated
  // byte endpoints are self-authenticating exactly like SigV4 — the 256-bit
  // capability IS the authentication, minted only after ACL/share checks and
  // verified fail-closed service-side (unknown/expired/revoked/consumed all
  // collapse to the service's own refusal, never data). The session wall in
  // front of them would kill the ratified anonymous share download by
  // construction — the exact doctrine the S3 class already carries.
  // Exact-path census, no wildcards: a new capability endpoint becomes
  // anonymous-reachable only by deliberately extending this list.
  const CAPABILITY_PATHS = [
    "/svc/avalon/api/v1/actions/download_object",
    "/svc/avalon/api/v1/actions/upload_object",
    "/svc/avalon/api/v1/actions/share_download",
  ];
  for (const capPath of CAPABILITY_PATHS) {
    router.all(
      capPath,
      (req, _res, next) => {
        // exact-path census entries carry no :serviceCode param shape — the
        // service is literally in the censused path, inject it for the
        // proxy's registry resolution (req.url stays intact for forwarding).
        (req as unknown as { params: Record<string, string> }).params = {
          ...(req as unknown as { params: Record<string, string> }).params,
          serviceCode: capPath.split("/")[2],
        };
        next();
      },
      proxyRequest,
    );
  }

  // Public-asset traffic class (S-ASSETS, P10): serve_public_asset is the
  // anonymous public perimeter BY BRICK DESIGN (`auth: "public"` in the
  // avalon route declaration) — the mail-client contract: an <img> fetch in
  // Gmail/Outlook carries no platform session, and the session wall in front
  // would break every published asset (logo, band strips, icons) in every
  // mail by construction. This is NOT capability-shaped on purpose: asset
  // keys are enumerable, and that is correct — the plane exists to publish
  // bytes meant for the anonymous internet; the scan-clean gate at publish
  // time (fail-closed) is the security boundary, not key secrecy. Exact
  // path, no wildcard — the ONLY anonymous non-ticket byte surface.
  router.all(
    "/svc/avalon/api/v1/actions/serve_public_asset",
    (req, _res, next) => {
      (req as unknown as { params: Record<string, string> }).params = {
        ...(req as unknown as { params: Record<string, string> }).params,
        serviceCode: "avalon",
      };
      next();
    },
    proxyRequest,
  );

  // All /svc/:serviceCode/* routes require authentication.
  // The microservice enforces specific permissions (e.g., EMAILSENDER_PROVIDERS_CREATE).
  router.all(
    "/svc/:serviceCode/*",
    rbacHandler([Permission.AUTHENTICATED_USER]),
    proxyRequest,
  );

  return router;
}
