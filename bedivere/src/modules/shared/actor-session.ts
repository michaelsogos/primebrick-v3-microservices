/**
 * actor-session — layer-neutral session factory.
 *
 * Minimal session carrying an explicit caller identity — forwarded actors
 * (NATS envelopes, webhook callers) and `"system:<code>"` fallbacks ride
 * the same ALS slot an HTTP request resolves, so svc writes get the real
 * actor through the normal `requireActor` pipeline.
 *
 * Home doctrine: this is a pure Session value-object factory — it has zero
 * persistence coupling and lives in the layer-neutral shared module so
 * transport/dispatch layers (controllers/) may import it without crossing
 * the `*-repo` persistence seam (layer-repo-import).
 */
import type { Session } from "@primebrick/sdk";

export const actorSession = (actor: string): Session => ({
  actor,
  roles: [],
  idpCode: null,
  idpOrg: null,
  idpUsername: null,
});
