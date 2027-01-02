/**
 * anomaly-section-map — the declarative routing of anomaly types to
 * conformity-center sections (arch-conformity-center DESIGN TIC DEFINITIVO
 * §5, 2027-01-01): "ogni tipo anomalia dichiara la sua sezione nella mappa
 * dichiarativa — rivelatore nuovo → eventi nella pagina giusta SENZA
 * toccare il cruscotto". Closed vocabulary like ANOMALY_TYPES itself:
 * extension by addition, never redesign; a new detector registers its type
 * here in the same commit — never an orphan.
 *
 * The never-hide-red fallback (WAVE C2 refinement, ledgered in the plan):
 * a type routes OUT of the security section only when its own section is
 * LIVING. Types routed to sections that do not exist yet (privacy,
 * identity…) and types unknown to the map stay visible in security — the
 * alternative would be red hidden behind an unbuilt page, the exact
 * anti-pattern the doctrine forbids. When a section is born, its types
 * leave the security bucket in the same commit that flips LIVING_SECTIONS.
 */

export type ConformitySection =
  | "security"
  | "identity"
  | "privacy"
  | "integrity"
  | "keys"
  | "files"
  | "dr"
  | "accessibility"
  | "documents";

export const ANOMALY_SECTION_MAP: Record<string, ConformitySection> = {
  // §5 ratified rows — privacy-routed types stay security-visible until
  // the privacy section lands (fallback above).
  MASS_EXPORT: "privacy",
  DATA_BREACH: "privacy",
  CREDENTIAL_SPRAYING: "security",
  BRUTEFORCE_DISTRIBUTED: "security",
  SCRAPING_CADENCE: "security",
  RATE_LIMIT_DEGRADED: "security",
  // WAVE C1/C4 — the integrity plane.
  AUDIT_WRITE_FAILURE: "integrity",
  AUDIT_CHAIN_GAP: "integrity",
  AUDIT_WRITE_CESSATION: "integrity",
  SCHEMA_DRIFT: "integrity",
  // §5 reserved rows for the behavioural detectors of the inventory —
  // registered now so the future detector commit never forgets the routing.
  MASS_USER_PROVISIONING: "identity",
  PASSWORD_RESET_CADENCE: "identity",
  LOGIN_FAILURE_CHRONIC: "identity",
  DORMANT_REVIVAL: "identity",
};

/**
 * Sections with a living posture implementation. The master composition and
 * the routing fallback both read this set — flipping it is the single
 * declarative act of a section landing.
 */
export const LIVING_SECTIONS: readonly ConformitySection[] = ["security", "integrity"];

/** Types governed by a LIVING section other than security — the exact set
 *  the security bucket must exclude. Everything else (security-routed,
 *  not-yet-living-routed, unknown-to-the-map) stays visible in security by
 *  the never-hide-red fallback. */
export function typesRoutedOutOfSecurity(): string[] {
  return Object.entries(ANOMALY_SECTION_MAP)
    .filter(([, section]) => section !== "security" && LIVING_SECTIONS.includes(section))
    .map(([type]) => type);
}

/** Types governed by the given living section — the section's own bucket. */
export function typesOfSection(section: ConformitySection): string[] {
  return Object.entries(ANOMALY_SECTION_MAP)
    .filter(([, s]) => s === section)
    .map(([type]) => type);
}
