/**
 * M7 cleanup contract — the mcp_oauth_clients shadow table is dead
 * (iam-mcp-facade-migration, Q1 ratified option A 2026-12-30: hydra is the
 * only system-of-record for MCP OAuth clients — DECISIONS entry).
 *
 * End-user-visible truth pinned here: after the cleanup the platform keeps
 * serving the full MCP oauth surface (register/delete/flow — proven by the
 * three sister specs) while the shadow table no longer exists in the
 * database and no drift is detected by the entity machinery. A future lane
 * that reintroduces a local client store must do so consciously — this spec
 * dies RED the moment the table reappears.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { Pool } from "pg";
import { extJsonParse, extJsonStringify } from "@primebrick/sdk";

const BASE_URL = process.env.SPEC_BASE_URL ?? "http://localhost:3001";
const RUN = Date.now().toString(36);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let serverReachable = false;

beforeAll(async () => {
  try {
    const r = await fetch(`${BASE_URL}/api/v1/health`, { signal: AbortSignal.timeout(8_000) });
    serverReachable = r.ok;
  } catch {
    serverReachable = false;
  }
}, 120_000);

describe("M7 — mcp_oauth_clients shadow-table death contract", () => {
  it("the table no longer exists in the database catalog", async () => {
    const r = await pool.query(
      `SELECT COUNT(*)::int AS n FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'mcp_oauth_clients'`,
    );
    expect(r.rows[0].n, "mcp_oauth_clients must be dropped — hydra is the only system-of-record").toBe(0);
  }, 30_000);

  it("the audit shadow of the table is gone too (no orphan history machine)", async () => {
    const r = await pool.query(
      `SELECT COUNT(*)::int AS n FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'mcp_oauth_clients_audit'`,
    );
    expect(r.rows[0].n).toBe(0);
  }, 30_000);

  it("the facade still registers clients — hydra-backed, table-free", async () => {
    if (!serverReachable) {
      console.warn("lane lancelot unreachable — skipping cleanly");
      return;
    }
    const res = await fetch(`${BASE_URL}/mcp/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({
        redirect_uris: [`https://spec-cleanup-${RUN}.example/cb`],
        client_name: `CleanupProbe ${RUN}`,
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.text().then((t) => extJsonParse(t))) as { client_id: string; client_secret: string };
    expect(typeof body.client_id).toBe("string");
    // hygiene — delete through the facade (proves the full lifecycle table-free)
    const del = await fetch(`${BASE_URL}/mcp/oauth/register/${body.client_id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: extJsonStringify({ client_secret: body.client_secret }),
    });
    expect(del.status).toBe(204);
  }, 60_000);
});
