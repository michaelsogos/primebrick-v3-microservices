/**
 * Cross-file serialization for live-stack migration specs. Flood contracts
 * share ONE live server, ONE socket IP (127.0.0.1) and ONE Redis keyspace —
 * and the IP-escalation ladder is per-IP GLOBAL by design (correct security
 * posture: hostility on one route is hostility, period). Two spec files
 * flooding concurrently would block each other — a test artifact, not a
 * product bug. The lock serializes whole FILES: each spec acquires it in
 * beforeAll (blocking-wait) and releases in afterAll. PX expiry is the
 * backstop against crashed workers.
 */

const LOCK_KEY = "primebrick:spec:live-stack-flood-lock";
const LOCK_TTL_MS = 180_000;

type Cmd = { sendCommand: (args: string[]) => Promise<unknown> };

export async function acquireLiveStackLock(redis: Cmd | null): Promise<string | null> {
  if (!redis) return null;
  const owner = `${process.pid}-${Math.random().toString(36).slice(2)}`;
  const deadline = Date.now() + LOCK_TTL_MS;
  for (;;) {
    const res = await redis.sendCommand(["SET", LOCK_KEY, owner, "PX", String(LOCK_TTL_MS), "NX"]);
    if (res === "OK") return owner;
    if (Date.now() > deadline) throw new Error("live-stack lock acquisition timed out");
    await new Promise((r) => setTimeout(r, 250));
  }
}

export async function releaseLiveStackLock(redis: Cmd | null, owner: string | null): Promise<void> {
  if (!redis || !owner) return;
  try {
    // release only if still ours — never steal a live lock
    const cur = await redis.sendCommand(["GET", LOCK_KEY]);
    if (cur === owner) await redis.sendCommand(["DEL", LOCK_KEY]);
  } catch {
    /* best effort */
  }
}
