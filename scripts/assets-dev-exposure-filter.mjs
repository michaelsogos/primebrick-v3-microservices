/**
 * assets-dev-exposure-filter.mjs — narrow public exposure filter for the
 * avalon public-asset serving plane (arch-object-storage S-ASSETS).
 *
 * Forwards ONLY `GET /api/v1/actions/serve_public_asset` requests upstream;
 * everything else is an indistinguishable 404 — the admin/entity/API surface
 * of the platform NEVER crosses this boundary. This is the local end of
 * whatever dev tunnel a developer puts in front of it (cloudflared quick
 * tunnel, ngrok, localtunnel, a VPS reverse proxy — the filter is the
 * invariant, the tunnel is interchangeable).
 *
 * Upstream shape (P10, 2026-12-28): the filter forwards THROUGH THE GATEWAY
 * (`127.0.0.1:3001`), never to avalon directly. In the UAT fleet topology
 * avalon publishes no host port at all — the gateway is the only stable
 * host-reachable edge by construction, and it carries the exact-path
 * anonymous exemption for serve_public_asset (the brick route is
 * `auth: "public"` by design; the mail-client contract). The public path
 * shape the tunnel exposes stays the narrow brick-native one — the
 * `/svc/avalon` prefix is an internal forwarding detail, rewritten here.
 *
 * See avalon/docs/dev-guide/public-assets-dev-exposure.mdx for the anatomy.
 */
import http from "node:http";

const LISTEN_PORT = 3019;
const GATEWAY = { host: "127.0.0.1", port: 3001 };
const ALLOWED_PATH = "/api/v1/actions/serve_public_asset";
const UPSTREAM_PREFIX = "/svc/avalon";

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://filter");
  if (url.pathname !== ALLOWED_PATH || req.method !== "GET") {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  const upstream = http.request(
    { host: GATEWAY.host, port: GATEWAY.port, path: `${UPSTREAM_PREFIX}${req.url}`, method: "GET" },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  upstream.end();
});

server.listen(LISTEN_PORT, "127.0.0.1", () => {
  console.log("[assets-filter] listening on 127.0.0.1:" + LISTEN_PORT + " forwarding " + ALLOWED_PATH + " via gateway:" + GATEWAY.port);
});
