/**
 * assets-dev-exposure-filter.mjs — narrow public exposure filter for the
 * avalon public-asset serving plane (arch-object-storage S-ASSETS).
 *
 * Forwards ONLY `GET /api/v1/actions/serve_public_asset` requests to avalon;
 * everything else is an indistinguishable 404 — the admin/entity/API surface
 * of avalon NEVER crosses this boundary. This is the local end of whatever
 * dev tunnel a developer puts in front of it (cloudflared quick tunnel,
 * ngrok, localtunnel, a VPS reverse proxy — the filter is the invariant,
 * the tunnel is interchangeable).
 *
 * See avalon/docs/dev-guide/public-assets-dev-exposure.mdx for the anatomy.
 */
import http from "node:http";

const LISTEN_PORT = 3019;
const AVALON = { host: "127.0.0.1", port: 3009 };
const ALLOWED_PATH = "/api/v1/actions/serve_public_asset";

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://filter");
  if (url.pathname !== ALLOWED_PATH || req.method !== "GET") {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  const upstream = http.request(
    { host: AVALON.host, port: AVALON.port, path: req.url, method: "GET" },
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
  console.log("[assets-filter] listening on 127.0.0.1:" + LISTEN_PORT + " forwarding " + ALLOWED_PATH + " to avalon:" + AVALON.port);
});
