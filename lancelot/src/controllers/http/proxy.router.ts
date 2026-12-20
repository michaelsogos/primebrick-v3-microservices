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

  // All /svc/:serviceCode/* routes require authentication.
  // The microservice enforces specific permissions (e.g., EMAILSENDER_PROVIDERS_CREATE).
  router.all(
    "/svc/:serviceCode/*",
    rbacHandler([Permission.AUTHENTICATED_USER]),
    proxyRequest,
  );

  return router;
}
