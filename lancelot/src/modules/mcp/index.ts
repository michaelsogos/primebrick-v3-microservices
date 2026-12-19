/**
 * MCP module entry point — module init only.
 *
 * HTTP mount lives in `src/controllers/http/mcp/index.ts` (controller boundary):
 * that module wires the stateless MCP endpoint and the OAuth 2.1 routers.
 */

import { setAuthPorts } from "./token-verifier.js";
import { logMcpStartupInfo, createMcpServer } from "./mcp-server.js";
import type { AuthPorts } from "@primebrick/sdk";

/**
 * Initialize the MCP module with auth ports.
 * Must be called once at startup, after `initAuthPorts()` has run.
 * Logs a summary of registered tools and entities.
 */
export function initMcpModule(ports: AuthPorts): void {
  setAuthPorts(ports);
  // Warm the shared tool registry at boot: registerGenericTools populates
  // the module-level toolDefs/toolHandlers maps as a side effect, and the
  // REST consumers (GET /api/v1/system/mcp/tools, POST .../mcp/call) read
  // exactly those maps. Before this warming they filled only when a real
  // MCP client hit the /mcp transport — in dev nobody ever does, and the
  // REST catalog answered EMPTY (measured 2026-12-18: 200 with zero tools —
  // the browser brain's entity slice found no catalog to consume). The
  // throwaway instance is the price of reusing the idempotent registration
  // exactly as the per-request path performs it — never a parallel registry.
  createMcpServer();
  logMcpStartupInfo();
}
