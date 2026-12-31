/**
 * probe-error-route — the operator smoke-test of the error-capture pipeline.
 *
 * Observability that cannot be verified on demand is observability you do not
 * have: this action exists so an admin can fire a real, shaped, uncaught error
 * through the genuine request pipeline at any time and watch it surface where
 * errors must surface — the OTel trace (span error status + exception event,
 * OpenObserve) and the error-tracking downstream (GlitchTip). The error is
 * deliberately shaped and unmistakable (`ProbeErrorCaptureError`, message
 * carries the probe marker) so it can never be mistaken for a real defect.
 *
 * Admin-gated by construction (Permission.AUTHENTICATED_ADMIN — the rbac
 * sentinel, never an entity permission): the blast radius of a misfire is a
 * noise entry in the error tracker, and even that must stay operator-only.
 */
import type { RpcRoute } from "@primebrick/sdk";
import { Permission } from "@primebrick/sdk";

export class ProbeErrorCaptureError extends Error {
  constructor(marker: string) {
    super(`probe error capture fired deliberately — marker ${marker}: this is the ops smoke-test of the error pipeline, never a defect`);
    this.name = "ProbeErrorCaptureError";
  }
}

export const probeErrorRoutes: RpcRoute[] = [
  {
    method: "POST" as const,
    path: "/api/v1/actions/probe_error_capture",
    permissions: [Permission.AUTHENTICATED_ADMIN],
    openapi: {
      summary: "Fire a deliberate pipeline error (ops smoke-test)",
      description:
        "Throws a shaped uncaught error inside the genuine request pipeline so the operator can verify end-to-end that errors surface in the tracing backend (span error + exception event) and in the error tracker. Admin-only; the probe error class and marker make the event unmistakable downstream.",
    },
    body: (raw: unknown) =>
      raw && typeof raw === "object" && typeof (raw as { marker?: unknown }).marker === "string"
        ? { marker: (raw as { marker: string }).marker.slice(0, 80) }
        : { marker: "unmarked" },
    handler: async (ctx) => {
      const body = ctx.body as { marker: string };
      throw new ProbeErrorCaptureError(body.marker);
    },
  },
];
