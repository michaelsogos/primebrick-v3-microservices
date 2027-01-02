/**
 * Serial task queue — the ingestion serialization contract (Batch G).
 *
 * End-user result under test: documentation ingestions never overlap, even
 * when a fleet boot fires ten registration frames in the same second. One
 * ingestion at a time means the embedding model works single-file: memory
 * stays bounded, the PG pool is never hammered by concurrent upsert storms,
 * and a slow ingestion never starves behind a pile of parallel siblings.
 * A failing task never wedges the queue — the next task still runs.
 */
import { describe, it, expect } from "vitest";
import { SerialTaskQueue } from "../serial-task-queue.js";

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("SerialTaskQueue", () => {
  it("concurrent submissions never overlap — the second task starts only after the first ends", async () => {
    const queue = new SerialTaskQueue();
    const events: string[] = [];
    const task = (name: string, ms: number) => async () => {
      events.push(`${name}:start`);
      await tick(ms);
      events.push(`${name}:end`);
    };
    await Promise.all([queue.enqueue(task("a", 30)), queue.enqueue(task("b", 10)), queue.enqueue(task("c", 1))]);
    // strict serialization: every start is preceded by the previous end
    expect(events).toEqual(["a:start", "a:end", "b:start", "b:end", "c:start", "c:end"]);
  });

  it("a FAILING task never wedges the queue — the next task still runs", async () => {
    const queue = new SerialTaskQueue();
    const events: string[] = [];
    const failing = async () => {
      events.push("fail:start");
      await tick(5);
      throw new Error("boom");
    };
    const healthy = async () => {
      events.push("healthy:ran");
    };
    await expect(queue.enqueue(failing)).rejects.toThrow("boom");
    await queue.enqueue(healthy);
    expect(events).toEqual(["fail:start", "healthy:ran"]);
  });

  it("the queue preserves the submitter's result value end-to-end", async () => {
    const queue = new SerialTaskQueue();
    const result = await queue.enqueue(async () => 42);
    expect(result).toBe(42);
  });
});
