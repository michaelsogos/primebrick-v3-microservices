/**
 * suspension-classes — the pure reason-class predicates of the restore
 * matrix. Leaf module with ZERO imports so every facade (entity write
 * hooks included) can apply the ratified rules without import cycles:
 * jobs.service ← suspension-restore ← facades, never the reverse.
 */

function classOf(reason: string | null | undefined): string {
  return (reason ?? "").split(":")[0] ?? "";
}

/** Manual resume is allowed for every class EXCEPT identity_config — a bare
 *  resume there re-produces the identical failure (the incoherence is in the
 *  declaration, not the transport). Ratified D11-A. */
export function manualRestoreAllowed(reason: string | null | undefined): boolean {
  return classOf(reason) !== "identity_config";
}

/** The edit-restore predicate — identity_config verdicts are configuration-
 *  bound, so a configuration write invalidates them. Other classes keep
 *  their ratified paths (re-registration/contract-change/manual). */
export function editRestores(reason: string | null | undefined): boolean {
  return classOf(reason) === "identity_config";
}
