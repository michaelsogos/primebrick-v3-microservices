/**
 * Serial task queue — one asynchronous task at a time, submission order
 * preserved (Batch G — ingestion serialization).
 *
 * Documentation ingestions must never overlap: the embedding model works
 * single-file so memory stays bounded, the PG pool never faces concurrent
 * upsert storms (the measured deadlock class of 2027-01-02: two parallel
 * ingestion passes deadlocked on docs_kb, then cascaded into unique-
 * constraint noise), and a slow ingestion never starves behind parallel
 * siblings.
 *
 * Failure isolation: a throwing task rejects ITS OWN enqueue promise but
 * never wedges the queue — the next task still runs. The queue itself
 * carries no domain meaning; it is a pure sequencing primitive.
 */
export class SerialTaskQueue {
  private tail: Promise<unknown> = Promise.resolve();

  /**
   * Enqueue `task` — it starts only after every previously enqueued task
   * has settled (resolved OR thrown). Returns the task's own promise.
   */
  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(() => task());
    // The chain must survive rejections: the next task waits on the
    // settled state, never on the failure, so the tail anchors on a
    // catch-swallowing projection — a wedged queue is the one failure
    // this class exists to make impossible.
    this.tail = run.catch(() => undefined);
    return run;
  }
}
