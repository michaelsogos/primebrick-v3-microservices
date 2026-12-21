/**
 * Docs-pack hash gate (R.52) — the pull-on-change decision point.
 *
 * One responsibility: given the hash a service announced, decide whether
 * the pack must be pulled — and make that decision ATOMIC. The gate keys
 * on the service code, so identical instances of the same brick carrying
 * the identical hash cost one pull total: the first frame wins the pull
 * (tryBeginPull marks it in-flight atomically), concurrent frames of the
 * sibling instances are refused while the pull is in flight, and once the
 * ingest lands the converged hash refuses everything until real change.
 *
 * A FAILED pull never converges: abandonPull clears the in-flight mark
 * without recording the hash, so the next frame retries — convergence is
 * rendezvous by repetition, which is exactly why the retry train inside
 * the pull is extinct.
 *
 * Process-memory only by design: a nimue restart re-opens every gate,
 * so all packs are re-pulled within one registration cadence — the
 * self-healing restart path needs no persistence and no special casing.
 * The ingest itself is hash-diffed per file, so even that re-pull is
 * cheap on the database side.
 */
export class DocsPackHashGate {
  private readonly hashByService = new Map<string, string>();
  private readonly inFlight = new Set<string>();

  /**
   * Atomic decision: returns true exactly once per (service, hash) change
   * and marks the pull in-flight in the same breath — concurrent frames
   * of identical instances can never double-pull. False when the hash is
   * undeclared, already converged, or already being pulled.
   */
  tryBeginPull(service: string, hash: string | undefined): boolean {
    if (!hash) return false;
    if (this.inFlight.has(service)) return false;
    if (this.hashByService.get(service) === hash) return false;
    this.inFlight.add(service);
    return true;
  }

  /** Success path: the hash is converged — same-hash frames never pull again. */
  recordIngest(service: string, hash: string): void {
    this.hashByService.set(service, hash);
    this.inFlight.delete(service);
  }

  /** Failure path: the gate stays open — the next frame retries. */
  abandonPull(service: string): void {
    this.inFlight.delete(service);
  }

  forget(service: string): void {
    this.hashByService.delete(service);
    this.inFlight.delete(service);
  }
}
