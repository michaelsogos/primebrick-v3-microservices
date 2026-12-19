/**
 * devwatch-probe — the hot-reload measurement surface of the docker-dev
 * doctrine (chancellor-docker-dev lane, 2026-12-18). Dev-container ONLY:
 * the custom health check is mounted by index.ts exclusively when
 * PRIMEBRICK_DEV_CONTAINER=1 — an env the dev-stack docker entry injects
 * and no production deployment carries. In every other shape this module
 * is dead import-cost-free code and the surface does not exist.
 *
 * Why it exists: the end-user truth of hot reload is "a host-side edit
 * changes what the container serves, within seconds". The only honest
 * measurement is a response whose content derives from a SOURCE FILE —
 * data-driven responses cannot witness a reload. The docker-dev spec
 * (D7) flips MARKER_A ↔ MARKER_B below and measures the flip through
 * /health on the published port. Why /health and not a governed RPC
 * route: the fabric requires the internal request signature on every
 * governed route (even Permission.PUBLIC — measured 2026-12-18, a raw
 * host-side fetch gets 401 AUTH_SIGNATURE_MISSING), while /health is
 * the infrastructure surface public by construction. Nothing sensitive
 * is exposed — the marker is literally this file's own constant.
 */

export const DEVWATCH_MARKER = "MARKER_A";

/** Custom-health-check shape of the sdk — `{ ok, ...extras }` passes
 *  through to the /health payload verbatim. */
export async function devwatchHealthCheck(): Promise<{ ok: boolean; marker: string }> {
  return { ok: true, marker: DEVWATCH_MARKER };
}
