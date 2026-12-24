import { z } from "zod";
import { LANG_RE } from "@primebrick/sdk";
import { zBoundedInt, zPartialNoDefaults } from "../shared/validation.js";

import type { CustomerStatus } from "../../domain/entities/customer_entity.js";
import { CUSTOMER_SORT_KEYS } from "./customer.meta.js";
import {
  ListQueryBaseSchema,
  ListFiltersQuerySchema,
  ListFilterConditionSchema,
} from "../shared/validation.js";

export const CustomerStatusSchema = z.enum(["ACTIVE", "INACTIVE"]) satisfies z.ZodType<CustomerStatus>;

export const FilterQueryArraySchema = ListFiltersQuerySchema;
export type FilterCondition = z.infer<typeof ListFilterConditionSchema>;
export type FilterConnector = "AND" | "OR";

export const CustomerListQuerySchema = ListQueryBaseSchema.extend({
  status: CustomerStatusSchema.optional(),
  sort_key: z.enum(CUSTOMER_SORT_KEYS as [string, ...string[]]).optional(),
});

export type CustomerListQuery = z.infer<typeof CustomerListQuerySchema>;

const CustomerBaseSchema = z.object({
  // Seq-bound (@SequenceField on the entity): the wire value is a
  // sequence DIRECTIVE ({seq:…}) or is omitted (default allocation) —
  // never a literal. `entityFieldValidator`/`checkEntityFields` owns the
  // shape contract; this schema stays permissive so the predicate is the
  // single source.
  code: z.unknown().optional(),
  status: CustomerStatusSchema.default("ACTIVE"),
  // Pair-bound (@IanaOf/writeMode:"once" on the entity): atomicity, shape and
  // the write-once freeze are derived invariants enforced by the core
  // predicate on the raw wire entity — never duplicated here. This schema
  // stays permissive so the predicate is the single source.
  onboarding_at: z.unknown().optional(),
  onboarding_time_zone: z.unknown().optional(),
  preferred_locale: z.preprocess(
    (v) => {
      if (v === "" || v === null || v === undefined) return undefined;
      return typeof v === "string" ? v.trim() : v;
    },
    z.string().regex(LANG_RE, "preferred_locale must be a BCP-47 tag (e.g. it-IT, en-US)").max(35).optional()
  ),
  // Identity + lazy uuid links to the CRM dictionaries. Contact channels
  // live on `customer_contacts`, LU addresses on `local_addresses`, the
  // fiscal datasheet on `customer_accounts` — never flat on this row.
  display_name: z.string().min(1).optional(),
  customer_type_uuid: z.string().uuid().optional(),
  qualification_uuid: z.string().uuid().optional(),
  marketing_qualification_uuid: z.string().uuid().optional(),
  company_dimension_uuid: z.string().uuid().optional(),
  // FLE born-secured columns (@FieldSecured on the entity): the wire shape
  // is a plain optional string exactly like any text field — the sealing is
  // a write-path concern the schema never sees. Declared explicitly because
  // zod strips undeclared keys: an undeclared secured field would silently
  // die here and NEVER reach custody — the worst kind of failure (no error,
  // no data). The fieldSecured meta enforcement owns the rest.
  email: z.string().max(320).nullish(),
  tax_code: z.string().max(64).nullish(),
});

// No cross-field refinements here by design: the onboarding pair is ONE
// logical field whose atomicity is a meta-derived invariant — the core
// predicate composes on the raw wire entity in the entity router, so a
// hand-authored superRefine would be drift duplicating the contract.
export const CustomerCreateBodySchema = CustomerBaseSchema;

export type CustomerCreateBody = z.infer<typeof CustomerCreateBodySchema>;

// Update schema: partial version of base schema. Same no-refinement
// contract as create — presence-based atomicity is stateless and lives
// in the derived predicate, never in per-entity zod.
export const CustomerUpdateBodySchema = zPartialNoDefaults(
  CustomerBaseSchema.extend({ version: zBoundedInt(0, Number.MAX_SAFE_INTEGER) }),
);

export type CustomerUpdateBody = z.infer<typeof CustomerUpdateBodySchema>;

export const CustomerAuditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(50),
});

export type CustomerAuditQuery = z.infer<typeof CustomerAuditQuerySchema>;

export const CustomerExportQuerySchema = CustomerListQuerySchema.extend({
  file_type: z.enum(["xlsx", "csv", "html"]),
  locale: z.string().optional(),
  timezone: z.string().optional(),
});

export type CustomerExportQuery = z.infer<typeof CustomerExportQuerySchema>;

export const CustomerDuplicateBodySchema = z.object({
  uuids: z.array(z.string().uuid()).min(1).max(50),
});

export type CustomerDuplicateBody = z.infer<typeof CustomerDuplicateBodySchema>;
