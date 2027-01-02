/**
 * data-protection vocabulary — the closed, self-testing taxonomy of sensitive
 * data types the scan engine detects. Ratified 2027-01-01 (18 types + user_agent
 * explicitly included), format/semantic bifurcation ratified 2027-01-02.
 *
 * Doctrine:
 * - CLOSED vocabulary: extension is addition of a union member in code +
 *   redeploy, never runtime configuration.
 * - FORMAT types carry a recognizable shape (email, ipv4...) — content scan
 *   can confirm and statistically cleanse. SEMANTIC types have no shape
 *   (person names...) — content scan can never prove nor refute them, their
 *   truth is the column-name vocabulary and resolution is declarative only.
 * - Every type embeds conformance examples: the spec iterates them, so a
 *   broken pattern can never ship silently.
 * - Name patterns match as snake_case token subsequences: `email` matches
 *   `email`, `user_email`, `email_address_backup` — never inside a token
 *   (`username` does NOT match `name` as a substring of letters).
 */

export interface NormativeMapping {
  framework: "gdpr" | "gdpr-art9" | "cpra-spi" | "hipaa" | "glba" | "ferpa";
  reference: string;
}

export interface DataProtectionType {
  type_id: string;
  class: "format" | "semantic";
  /** 1 (low) .. 5 (critical) — art.9/SPI/credentials weigh more */
  severity_weight: number;
  name_patterns: { strong: string[]; weak: string[] };
  /** postgres types that are near-certain carriers (inet → ip types) */
  pg_type_hints: string[];
  format_patterns: RegExp[];
  examples: { positive: string[]; negative: string[] };
  normative: NormativeMapping[];
  /** whether the type participates in the right-to-erasure cascade */
  oblivion_relevant: boolean;
}

const re = (src: string, flags = "i") => new RegExp(src, flags);

export const DATA_PROTECTION_TYPES: DataProtectionType[] = [
  // ---------------------------------------------------------------- FORMAT
  {
    type_id: "email_address",
    class: "format",
    severity_weight: 3,
    name_patterns: {
      strong: ["email", "email_address", "e_mail", "mail_address"],
      weak: ["mail"],
    },
    pg_type_hints: [],
    format_patterns: [
      re("\\b[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}\\b"),
    ],
    examples: {
      positive: ["michael.sogos@example.com", "contact: a.b-c@sub.example.org"],
      negative: ["no at sign here", "single@word"],
    },
    normative: [
      { framework: "gdpr", reference: "art.4.1 personal data" },
      { framework: "hipaa", reference: "safe-harbor #6 email addresses" },
      { framework: "cpra-spi", reference: "PI §1798.140(v) internet activity adjacency" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "ipv4_address",
    class: "format",
    severity_weight: 3,
    name_patterns: {
      strong: ["ip", "ipv4", "ip_address", "client_ip", "remote_addr", "source_ip"],
      weak: ["addr"],
    },
    pg_type_hints: ["inet", "cidr"],
    format_patterns: [
      re("\\b(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)(?:\\.(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)){3}\\b"),
    ],
    examples: {
      positive: ["192.168.1.24", "host 10.0.0.1 failed", "8.8.8.8"],
      negative: ["version 1.2.3", "no digits here"],
    },
    normative: [
      { framework: "gdpr", reference: "art.4.1 online identifier" },
      { framework: "hipaa", reference: "safe-harbor #15 IP addresses" },
      { framework: "cpra-spi", reference: "PI internet or electronic network activity" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "ipv6_address",
    class: "format",
    severity_weight: 3,
    name_patterns: {
      strong: ["ipv6", "ipv6_address"],
      weak: [],
    },
    pg_type_hints: ["inet", "cidr"],
    format_patterns: [
      re("\\b(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}\\b"),
      re("\\b(?:[0-9a-f]{1,4}:){1,7}:(?:[0-9a-f]{1,4})?\\b"),
    ],
    examples: {
      positive: ["2001:0db8:85a3:0000:0000:8a2e:0370:7334", "fe80::1"],
      negative: ["no colons here", "time 12:30:45"],
    },
    normative: [
      { framework: "gdpr", reference: "art.4.1 online identifier" },
      { framework: "hipaa", reference: "safe-harbor #15 IP addresses" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "phone_number",
    class: "format",
    severity_weight: 3,
    name_patterns: {
      strong: ["phone", "phone_number", "mobile", "mobile_number", "telephone", "msisdn"],
      weak: ["tel"],
    },
    pg_type_hints: [],
    format_patterns: [
      // international E.164-ish: mandatory + prefix, grouped digits
      re("\\+\\d{1,3}[\\s.-]?\\(?\\d{2,4}\\)?[\\s.-]?\\d{3,4}[\\s.-]?\\d{3,4}\\b"),
    ],
    examples: {
      positive: ["+39 333 1234567", "+1-555-234-8899", "+44 20 7946 0958"],
      negative: ["order 12345 total", "call 333 maybe"],
    },
    normative: [
      { framework: "gdpr", reference: "art.4.1 personal data" },
      { framework: "hipaa", reference: "safe-harbor #4 phone numbers" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "tax_identifier",
    class: "format",
    severity_weight: 4,
    name_patterns: {
      strong: ["tax_id", "tax_code", "codice_fiscale", "cf", "ssn", "fiscal_code"],
      weak: ["vat"],
    },
    pg_type_hints: [],
    format_patterns: [
      // Italian codice fiscale: 6 letters + 2 digits + letter + 2 digits + letter + 3 digits + letter
      re("\\b[A-Z]{6}\\d{2}[A-Z]\\d{2}[A-Z]\\d{3}[A-Z]\\b"),
      // US SSN dashed shape
      re("\\b\\d{3}-\\d{2}-\\d{4}\\b"),
    ],
    examples: {
      positive: ["SGSMHL80A01H501Z", "SSN 123-45-6789"],
      negative: ["plain words", "12345"],
    },
    normative: [
      { framework: "gdpr", reference: "art.4.1 personal data — national identifier" },
      { framework: "cpra-spi", reference: "SPI §1798.140(ae) social security number" },
      { framework: "hipaa", reference: "safe-harbor #7 social security numbers" },
      { framework: "glba", reference: "NPI personally identifiable financial information" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "bank_account",
    class: "format",
    severity_weight: 4,
    name_patterns: {
      strong: ["iban", "bank_account", "account_iban", "swift_account"],
      weak: ["account_number"],
    },
    pg_type_hints: [],
    format_patterns: [
      // IBAN: 2 letters country + 2 check digits + up to 30 alnum BBAN
      re("\\b[A-Z]{2}\\d{2}[A-Z0-9]{10,30}\\b"),
    ],
    examples: {
      positive: ["IT60X0542811101000000123456", "DE89370400440532013000"],
      negative: ["plain words here", "ab12"],
    },
    normative: [
      { framework: "gdpr", reference: "art.4.1 personal data" },
      { framework: "glba", reference: "NPI account information" },
      { framework: "hipaa", reference: "safe-harbor #10 account numbers" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "credentials",
    class: "format",
    severity_weight: 5,
    name_patterns: {
      strong: ["password", "password_hash", "secret", "api_key", "private_key", "credential"],
      weak: ["token", "secret_key"],
    },
    pg_type_hints: [],
    format_patterns: [
      // bcrypt $2a/$2b/$2y + cost + 53 chars
      re("\\$2[aby]\\$\\d{2}\\$[./A-Za-z0-9]{53}"),
      // argon2 encoded
      re("\\$argon2(?:id|i|d)?\\$"),
      // PEM blocks
      re("-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
      // JWT shape: three base64url segments, header starts eyJ
      re("\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\b"),
    ],
    examples: {
      positive: [
        "$2b$12$LJ3m4y5uXmXqE3WfJ8Z7QeKqYgD1WmH7yHn8vY1kFhG2jXw9s0uGe",
        "-----BEGIN PRIVATE KEY-----",
      ],
      negative: ["plain note text", "cost is $25 total"],
    },
    normative: [
      { framework: "gdpr", reference: "art.32 security of processing — credential material" },
      { framework: "cpra-spi", reference: "SPI §1798.140(ae) credentials allowing account access" },
      { framework: "glba", reference: "NPI access credentials" },
    ],
    oblivion_relevant: false,
  },
  {
    type_id: "device_identifier",
    class: "format",
    severity_weight: 3,
    name_patterns: {
      strong: ["mac_address", "device_id", "device_identifier", "imei", "serial_number"],
      weak: ["mac"],
    },
    pg_type_hints: ["macaddr", "macaddr8"],
    format_patterns: [
      // MAC address colon/hyphen separated
      re("\\b[0-9a-f]{2}(?::[0-9a-f]{2}){5}\\b"),
      re("\\b[0-9a-f]{2}(?:-[0-9a-f]{2}){5}\\b"),
    ],
    examples: {
      positive: ["aa:bb:cc:dd:ee:ff", "AA-BB-CC-DD-EE-FF"],
      negative: ["plain text", "aa:bb"],
    },
    normative: [
      { framework: "gdpr", reference: "art.4.1 online identifier" },
      { framework: "hipaa", reference: "safe-harbor #13 device identifiers and serial numbers" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "user_agent",
    class: "format",
    severity_weight: 2,
    name_patterns: {
      strong: ["user_agent", "ua_string", "agent_string"],
      weak: ["agent"],
    },
    pg_type_hints: [],
    format_patterns: [
      re("\\b(?:Mozilla/\\d|AppleWebKit/|Chrome/\\d|Firefox/\\d|Edg/\\d|OPR/\\d|curl/\\d|okhttp/\\d|PostmanRuntime/\\d)"),
    ],
    examples: {
      positive: ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", "curl/8.5.0"],
      negative: ["plain words here", "the agent said nothing"],
    },
    normative: [
      { framework: "gdpr", reference: "art.4.1 online identifier adjacency — fingerprinting surface" },
      { framework: "cpra-spi", reference: "PI internet or electronic network activity information" },
    ],
    oblivion_relevant: true,
  },

  // -------------------------------------------------------------- SEMANTIC
  {
    type_id: "person_name",
    class: "semantic",
    severity_weight: 4,
    name_patterns: {
      strong: ["first_name", "last_name", "full_name", "surname", "given_name", "family_name", "middle_name", "maiden_name"],
      weak: ["name"],
    },
    pg_type_hints: [],
    format_patterns: [],
    examples: { positive: [], negative: [] },
    normative: [
      { framework: "gdpr", reference: "art.4.1 personal data — name" },
      { framework: "hipaa", reference: "safe-harbor #1 names" },
      { framework: "ferpa", reference: "PII from education records — student name" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "government_id",
    class: "semantic",
    severity_weight: 4,
    name_patterns: {
      strong: ["passport", "passport_number", "id_card", "national_id", "driving_license", "license_number", "document_number"],
      weak: ["id_number"],
    },
    pg_type_hints: [],
    format_patterns: [],
    examples: { positive: [], negative: [] },
    normative: [
      { framework: "gdpr", reference: "art.4.1 personal data — identification number" },
      { framework: "hipaa", reference: "safe-harbor #11 certificate/license numbers" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "birth_date",
    class: "semantic",
    severity_weight: 3,
    name_patterns: {
      strong: ["birth_date", "date_of_birth", "dob", "birthday", "born_on"],
      weak: ["birth"],
    },
    pg_type_hints: [],
    format_patterns: [],
    examples: { positive: [], negative: [] },
    normative: [
      { framework: "gdpr", reference: "art.4.1 personal data" },
      { framework: "hipaa", reference: "safe-harbor #3 dates except year" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "postal_address",
    class: "semantic",
    severity_weight: 3,
    name_patterns: {
      strong: ["street_address", "postal_address", "address_line1", "address_line2", "zip_code", "postal_code", "home_address"],
      weak: ["address", "zip", "street"],
    },
    pg_type_hints: [],
    format_patterns: [],
    examples: { positive: [], negative: [] },
    normative: [
      { framework: "gdpr", reference: "art.4.1 personal data — location data adjacency" },
      { framework: "hipaa", reference: "safe-harbor #2 geographic subdivisions smaller than state" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "geolocation_precise",
    class: "semantic",
    severity_weight: 4,
    name_patterns: {
      strong: ["latitude", "longitude", "lat_lng", "geo_coordinates", "gps_coordinates", "geolocation"],
      weak: ["lat", "lng", "geo"],
    },
    pg_type_hints: [],
    format_patterns: [],
    examples: { positive: [], negative: [] },
    normative: [
      { framework: "gdpr", reference: "art.4.1 location data" },
      { framework: "cpra-spi", reference: "SPI §1798.140(ae) precise geolocation" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "private_communication_content",
    class: "semantic",
    severity_weight: 4,
    name_patterns: {
      strong: ["message_body", "email_body", "email_content", "message_content", "chat_content", "conversation_content"],
      weak: ["body", "content", "message", "notes"],
    },
    pg_type_hints: [],
    format_patterns: [],
    examples: { positive: [], negative: [] },
    normative: [
      { framework: "gdpr", reference: "art.4.1 personal data — communication content" },
      { framework: "cpra-spi", reference: "SPI §1798.140(ae) content of communications" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "biometric_data",
    class: "semantic",
    severity_weight: 5,
    name_patterns: {
      strong: ["biometric", "fingerprint", "face_template", "voiceprint", "iris_scan", "biometric_template"],
      weak: [],
    },
    pg_type_hints: [],
    format_patterns: [],
    examples: { positive: [], negative: [] },
    normative: [
      { framework: "gdpr-art9", reference: "art.9 biometric data for unique identification" },
      { framework: "cpra-spi", reference: "SPI §1798.140(ae) biometric information" },
      { framework: "hipaa", reference: "safe-harbor #16 biometric identifiers" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "health_data",
    class: "semantic",
    severity_weight: 5,
    name_patterns: {
      strong: ["health_data", "medical_record", "diagnosis", "patient_condition", "prescription", "medical_history", "health_status"],
      weak: ["health", "medical", "patient"],
    },
    pg_type_hints: [],
    format_patterns: [],
    examples: { positive: [], negative: [] },
    normative: [
      { framework: "gdpr-art9", reference: "art.9 data concerning health" },
      { framework: "cpra-spi", reference: "SPI §1798.140(ae) health information" },
      { framework: "hipaa", reference: "PHI — protected health information core" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "special_category_art9",
    class: "semantic",
    severity_weight: 5,
    name_patterns: {
      strong: ["religion", "ethnicity", "ethnic_origin", "political_opinion", "union_membership", "sexual_orientation", "racial_origin", "philosophical_belief"],
      weak: ["race", "political"],
    },
    pg_type_hints: [],
    format_patterns: [],
    examples: { positive: [], negative: [] },
    normative: [
      { framework: "gdpr-art9", reference: "art.9 special categories — racial/ethnic/political/religious/union/orientation" },
      { framework: "cpra-spi", reference: "SPI §1798.140(ae) racial or ethnic origin, religious or philosophical beliefs, union membership" },
    ],
    oblivion_relevant: true,
  },
  {
    type_id: "account_username",
    class: "semantic",
    severity_weight: 2,
    name_patterns: {
      strong: ["username", "user_login", "login_name", "screen_name", "user_handle"],
      weak: ["handle", "login"],
    },
    pg_type_hints: [],
    format_patterns: [],
    examples: { positive: [], negative: [] },
    normative: [
      { framework: "gdpr", reference: "art.4.1 online identifier adjacency" },
      { framework: "ferpa", reference: "PII — student identifier adjacency" },
    ],
    oblivion_relevant: true,
  },
];

// ---------------------------------------------------------------------------
// Static classification — the name/pg_type layer (never content)
// ---------------------------------------------------------------------------

export interface ColumnFacts {
  column: string;
  pg_type: string;
  declared: {
    secured?: boolean;
    personal_data?: boolean;
    opt_out?: { reason: string };
  };
}

export type StaticVerdict =
  | { outcome: "declared-protected" }
  | { outcome: "declared-exempt" }
  | { outcome: "suspect"; type_id: string; evidence: "vocab-strong" | "vocab-weak" | "pg-hint" }
  | { outcome: "clean-slate" };

/** snake_case token subsequence match: pattern tokens must appear contiguously
 *  in the column tokens. `email` matches `user_email`; `name` never matches
 *  `username` (that is one token, not a token boundary). */
function tokensOf(name: string): string[] {
  return name.toLowerCase().split(/[_\s.-]+/).filter((t) => t.length > 0);
}

function matchesAsTokens(columnTokens: string[], pattern: string): boolean {
  const pat = tokensOf(pattern);
  if (pat.length === 0 || pat.length > columnTokens.length) return false;
  outer: for (let start = 0; start + pat.length <= columnTokens.length; start++) {
    for (let i = 0; i < pat.length; i++) {
      if (columnTokens[start + i] !== pat[i]) continue outer;
    }
    return true;
  }
  return false;
}

interface StaticMatch {
  type: DataProtectionType;
  evidence: "vocab-strong" | "vocab-weak";
  patternLength: number;
}

export function classifyColumnStatic(facts: ColumnFacts): StaticVerdict {
  // declared truth wins first — protection and exemption are machine facts,
  // never overridden by heuristics
  if (facts.declared.secured === true) return { outcome: "declared-protected" };
  if (facts.declared.opt_out) return { outcome: "declared-exempt" };

  const columnTokens = tokensOf(facts.column);
  const strong: StaticMatch[] = [];
  const weak: StaticMatch[] = [];

  for (const type of DATA_PROTECTION_TYPES) {
    for (const p of type.name_patterns.strong) {
      if (matchesAsTokens(columnTokens, p)) {
        strong.push({ type, evidence: "vocab-strong", patternLength: tokensOf(p).length });
        break;
      }
    }
  }

  if (strong.length > 0) {
    // longest pattern wins (specificity); ties broken by severity weight
    strong.sort((a, b) => b.patternLength - a.patternLength || b.type.severity_weight - a.type.severity_weight);
    return { outcome: "suspect", type_id: strong[0].type.type_id, evidence: "vocab-strong" };
  }

  // pg_type physical hints — inet/cidr/macaddr are near-certain carriers
  const pgType = facts.pg_type.toLowerCase();
  for (const type of DATA_PROTECTION_TYPES) {
    if (type.pg_type_hints.includes(pgType)) {
      return { outcome: "suspect", type_id: type.type_id, evidence: "pg-hint" };
    }
  }

  for (const type of DATA_PROTECTION_TYPES) {
    for (const p of type.name_patterns.weak) {
      if (matchesAsTokens(columnTokens, p)) {
        weak.push({ type, evidence: "vocab-weak", patternLength: tokensOf(p).length });
        break;
      }
    }
  }

  if (weak.length > 0) {
    weak.sort((a, b) => b.patternLength - a.patternLength || b.type.severity_weight - a.type.severity_weight);
    return { outcome: "suspect", type_id: weak[0].type.type_id, evidence: "vocab-weak" };
  }

  return { outcome: "clean-slate" };
}

// ---------------------------------------------------------------------------
// Content scan — the format battery (format types only, never semantics)
// ---------------------------------------------------------------------------

const FORMAT_TYPES = DATA_PROTECTION_TYPES.filter((t) => t.class === "format");

/** Scan one string value against every format-type pattern.
 *  Returns the type_ids of all matching types, in vocabulary order. */
export function scanStringValue(value: string): string[] {
  const hits: string[] = [];
  for (const type of FORMAT_TYPES) {
    if (type.format_patterns.some((p) => p.test(value))) {
      hits.push(type.type_id);
    }
  }
  return hits;
}

/** Recursively extract every string leaf of a json-ish value.
 *  Strings are their own leaf; arrays/objects are walked; numbers, booleans,
 *  nulls and dates never scan as strings. */
export function walkStringLeaves(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) {
    return value.flatMap((item) => walkStringLeaves(item));
  }
  if (value !== null && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).flatMap((item) => walkStringLeaves(item));
  }
  return [];
}
