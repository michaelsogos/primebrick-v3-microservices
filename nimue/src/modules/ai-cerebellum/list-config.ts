/**
 * List configuration for the `ai_cerebellum` entity — single source of truth
 * for which fields are exposed in list rows, which columns exist in meta, and
 * which fields are sortable/searchable/filterable.
 *
 * Mirrors `ai-models/list-config.ts` — small reference table.
 */
import type { MetaColumn } from "@primebrick/sdk";

/** Raw list column literal — canonical `MetaColumn` shape minus the
 *  flags injected by the normalize step (`sticky`). `audited` stays
 *  authorable: it is the platform contract for server-owned writes —
 *  never user input, never form-editable (be-v3 precedent:
 *  `last_synced_at`, `suspended_at`, `fired_at`).
 *  `order` is explicit per column — array position MUST NOT matter. */
export type AiCerebellumListColumn = Omit<MetaColumn, "sticky">;

export const AI_CEREBELLUM_DEFAULT_SORT = { key: "name", dir: "asc" as const };

export const AI_CEREBELLUM_STICKY_COLUMN_KEYS = ["assistant_key"] as const;

const AI_CEREBELLUM_RAW_COLUMNS: AiCerebellumListColumn[] = [
  { key: "assistant_key", label_key: "nimue.entities.ai_cerebellum.fields.assistant_key", type: "text", order: 0, hideable: false },
  // Entity-backed client dictionary (arch auto-wired cascade, lane 8): the
  // picker options are the DISTINCT model_id values of the ai_model catalog
  // rows — declared once here, consumed governed everywhere.
  { key: "model_id", label_key: "nimue.entities.ai_cerebellum.fields.model_id", type: "text", order: 1, options_source: { entity: "ai_model", value_field: "model_id" } },
  // The cascade dependent: options are the DISTINCT dtype values of the
  // ai_model catalog, scoped client-side to rows whose model_id equals the
  // pivot — disabled-until-pivot, reset-on-pivot-change, auto-select-single
  // are the governed semantics every surface inherits.
  { key: "dtype", label_key: "nimue.entities.ai_cerebellum.fields.dtype", type: "text", order: 1.5, options_source: { entity: "ai_model", value_field: "dtype" }, depends_on: { field: "model_id", filter_field: "model_id" } },
  // `audited` — server-owned write: the service derives the value from
  // assistant_key on every write, the client never authors it. This is the
  // contract fact that exempts create-completeness (checkEntityFields) and
  // keeps the field out of every form surface. NEVER `immutable`: bogus
  // client input is tolerated and overwritten, never a contract violation.
  { key: "name", label_key: "nimue.entities.ai_cerebellum.fields.name", type: "text", order: 2, audited: true },
  { key: "description_key", label_key: "nimue.entities.ai_cerebellum.fields.description_key", type: "text", format: "i18n_key", order: 3, sortable: false, default_visible: false },
  { key: "enable_thinking", label_key: "nimue.entities.ai_cerebellum.fields.enable_thinking", type: "badge", order: 4, default_visible: true, badge: { values: { true: { label_key: "nimue.entities.ai_cerebellum.thinking.true", color: "violet-300" }, false: { label_key: "nimue.entities.ai_cerebellum.thinking.false" } } } },
  { key: "temperature", label_key: "nimue.entities.ai_cerebellum.fields.temperature", type: "number", order: 5, default_visible: true },
  { key: "top_p", label_key: "nimue.entities.ai_cerebellum.fields.top_p", type: "number", order: 6, sortable: false, default_visible: true },
  { key: "max_tokens", label_key: "nimue.entities.ai_cerebellum.fields.max_tokens", type: "number", order: 7, default_visible: true },
  { key: "repetition_penalty", label_key: "nimue.entities.ai_cerebellum.fields.repetition_penalty", type: "number", order: 8, sortable: false, default_visible: false },
];

const stickyKeySet = new Set<string>(AI_CEREBELLUM_STICKY_COLUMN_KEYS);

/** Canonical `MetaColumn[]`: injects `sticky`.
 *  `order` is declared explicitly per column. */
export const AI_CEREBELLUM_LIST_COLUMNS: MetaColumn[] = AI_CEREBELLUM_RAW_COLUMNS.map((c) => ({
  ...c,
  ...(stickyKeySet.has(c.key) ? { sticky: true } : {}),
}));






