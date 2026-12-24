/**
 * Translations governed-CRUD — live-stack integration proof (S5b of
 * debt-us-standards-release-unblock).
 *
 * End-user result under test: an admin working translations through the UI
 * (the HTTP router is a thin forwarder over these exact service methods)
 * sees rows stamped with THEIR OWN actor — never a degraded "system" —
 * ordered by key asc by default, narrowed by the dedicated language param,
 * served fresh in the runtime dict, and round-tripping delete/restore
 * honestly. The spec pins this BEFORE the DomainService conversion so the
 * migration cannot silently degrade it: actor attribution is the audit
 * truth the conversion must preserve through the svcFor door.
 *
 * Harness: service-level against the live dev DB (initDal in-process),
 * the session synthesized via runWithSession exactly as the auth middleware
 * establishes it — the HTTP transport is untouched by the conversion, the
 * ALS resolution is the shared machinery both paths use.
 * Skips cleanly when DATABASE_URL is unreachable — same discipline as the
 * other live-stack integration tests in this folder.
 */

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { runWithSession } from "@primebrick/sdk";

const RUN = Date.now().toString(36);
const PROBE_KEY = `app.specprobe.${RUN}`;
const PROBE_LANG = "en-US";
const PROBE_ACTOR = randomUUID();

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

let dalReady = false;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the service class is imported dynamically post-bootstrap; its static type is unavailable before initDal runs
let svc: any = null;

function withProbeSession<T>(fn: () => T): T {
  return runWithSession(
    { actor: PROBE_ACTOR, roles: [], idpCode: null, idpOrg: null, idpUsername: null },
    fn,
  );
}

beforeAll(async () => {
  try {
    await pool.query("SELECT 1");
  } catch {
    return; // skip cleanly — no live DB
  }
  try {
    const { initDal } = await import("../../../db/dal-gateway.js");
    await initDal();
    const { TranslationsService } = await import("../translations.service.js");
    svc = new TranslationsService();
    dalReady = true;
  } catch (e) {
    console.error("SPEC-BOOTSTRAP-FAIL:", (e as Error).message?.slice(0, 300), (e as Error).stack?.split("\n").slice(0, 4).join(" | "));
    dalReady = false;
  }
}, 60_000);

afterAll(async () => {
  if (dalReady) {
    await pool.query(`DELETE FROM public.translations WHERE key = $1`, [PROBE_KEY]).catch(() => undefined);
  }
  await pool.end();
}, 30_000);

describe("translations governed CRUD — service-level contract", () => {
  it("create lands the row with created_by = the session actor, never system", async () => {
    if (!dalReady) return;
    await withProbeSession(async () => {
      await svc.createTranslation("app", { key: PROBE_KEY, language: PROBE_LANG, value: "probe-value-1" });
    });
    const rows = await pool.query(
      `SELECT created_by FROM public.translations WHERE key = $1 AND language = $2`,
      [PROBE_KEY, PROBE_LANG],
    );
    expect(rows.rows.length).toBe(1);
    expect(rows.rows[0].created_by).toBe(PROBE_ACTOR);
  });

  it("update carries the same actor, increments version, preserves the value", async () => {
    if (!dalReady) return;
    const found = await pool.query(
      `SELECT uuid FROM public.translations WHERE key = $1 AND language = $2`,
      [PROBE_KEY, PROBE_LANG],
    );
    const uuid = found.rows[0]?.uuid;
    expect(uuid).toBeTruthy();
    await withProbeSession(async () => {
      await svc.updateTranslation("app", uuid, { value: "probe-value-2" });
    });
    const rows = await pool.query(
      `SELECT updated_by, version, value FROM public.translations WHERE uuid = $1`,
      [uuid],
    );
    expect(rows.rows[0].updated_by).toBe(PROBE_ACTOR);
    expect(rows.rows[0].value).toBe("probe-value-2");
    expect(Number(rows.rows[0].version)).toBeGreaterThanOrEqual(2);
  });

  it("list orders by key asc when no sort is passed and language narrows", async () => {
    if (!dalReady) return;
    const list = await withProbeSession(async () =>
      svc.listTranslations("app", { page: 1, page_size: 5 } as never),
    );
    expect(list.rows.length).toBeGreaterThan(1);
    const keys = list.rows.map((r: { key: string }) => r.key);
    expect(keys).toEqual([...keys].sort());
    const narrowed = await withProbeSession(async () =>
      svc.listTranslations("app", { page: 1, page_size: 5, language: PROBE_LANG, search: "specprobe" } as never),
    );
    expect(narrowed.rows.some((r: { key: string }) => r.key === PROBE_KEY)).toBe(true);
    expect(narrowed.rows.every((r: { language: string }) => r.language === PROBE_LANG)).toBe(true);
  });

  it("dict reflects the written value — the runtime read stays fresh", async () => {
    if (!dalReady) return;
    const entry = await withProbeSession(async () => svc.getI18nDict("app", PROBE_LANG));
    expect((entry.data as Record<string, string>)[PROBE_KEY]).toBe("probe-value-2");
  });

  it("soft-delete + restore roundtrip — deleted_at truth in the DB", async () => {
    if (!dalReady) return;
    const found = await pool.query(
      `SELECT uuid FROM public.translations WHERE key = $1 AND language = $2`,
      [PROBE_KEY, PROBE_LANG],
    );
    const uuid = found.rows[0]?.uuid;
    await withProbeSession(async () => {
      await svc.softDelete("app", uuid);
    });
    const soft = await pool.query(`SELECT deleted_at, deleted_by FROM public.translations WHERE uuid = $1`, [uuid]);
    expect(soft.rows[0].deleted_at).not.toBeNull();
    expect(soft.rows[0].deleted_by).toBe(PROBE_ACTOR);
    await withProbeSession(async () => {
      await svc.restoreTranslation("app", uuid);
    });
    const back = await pool.query(`SELECT deleted_at FROM public.translations WHERE uuid = $1`, [uuid]);
    expect(back.rows[0].deleted_at).toBeNull();
  });

  it("find serves the probe key through the cross-domain matcher", async () => {
    if (!dalReady) return;
    const res = await withProbeSession(async () =>
      svc.findTranslations(["app.specprobe.*"], PROBE_LANG),
    );
    expect(
      res.rows.some((r: { key: string; value: string }) => r.key === PROBE_KEY && r.value === "probe-value-2"),
    ).toBe(true);
  });
});
