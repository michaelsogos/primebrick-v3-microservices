/**
 * List configuration for the `ai_model` entity — single source of truth for
 * which fields are exposed in list rows, which columns exist in meta, and
 * which fields are sortable/searchable/filterable.
 *
 * Mirrors the `customers/list-config.ts` pattern but simplified for a small
 * reference table (~3-10 rows).
 */
import type { MetaColumn } from "@primebrick/sdk";

/** Raw list column literal — canonical `MetaColumn` shape minus the
 *  flags injected by the normalize step (`sticky`, `audited`).
 *  `order` is explicit per column — array position MUST NOT matter. */
export type AiModelListColumn = Omit<MetaColumn, "sticky" | "audited">;

export const AI_MODEL_DEFAULT_SORT = { key: "sort_order", dir: "asc" as const };

export const AI_MODEL_STICKY_COLUMN_KEYS = ["model_id"] as const;

const AI_MODEL_RAW_COLUMNS: AiModelListColumn[] = [
  { key: "model_id", label_key: "nimue.entities.ai_model.fields.model_id", type: "text", order: 0, hideable: false },
  { key: "engine_type", label_key: "nimue.entities.ai_model.fields.engine_type", type: "badge", order: 1, searchable: false, default_visible: true, badge: { values: { onnx: { label_key: "nimue.entities.ai_model.engine_type.onnx", color: "violet-300" } } } },
  { key: "dtype", label_key: "nimue.entities.ai_model.fields.dtype", type: "text", order: 2, default_visible: true },
  { key: "name", label_key: "nimue.entities.ai_model.fields.name", type: "text", order: 3 },
  { key: "power_level", label_key: "nimue.entities.ai_model.fields.power_level", type: "badge", order: 4, hideable: false, immutable: true, badge: { values: { "1": { label_key: "nimue.entities.ai_model.power_level.1" }, "2": { label_key: "nimue.entities.ai_model.power_level.2", color: "blue-300" }, "3": { label_key: "nimue.entities.ai_model.power_level.3", color: "emerald-300" }, "4": { label_key: "nimue.entities.ai_model.power_level.4", color: "amber-300" }, "5": { label_key: "nimue.entities.ai_model.power_level.5", color: "rose-300" } } } },
  { key: "rank", label_key: "nimue.entities.ai_model.fields.rank", type: "number", order: 5, immutable: true },
  { key: "enable_thinking", label_key: "nimue.entities.ai_model.fields.enable_thinking", type: "badge", order: 6, default_visible: true, badge: { values: { true: { label_key: "nimue.entities.ai_model.thinking.true", color: "violet-300" }, false: { label_key: "nimue.entities.ai_model.thinking.false" } } } },
  { key: "temperature", label_key: "nimue.entities.ai_model.fields.temperature", type: "number", order: 7, default_visible: true },
  { key: "top_p", label_key: "nimue.entities.ai_model.fields.top_p", type: "number", order: 8, sortable: false, default_visible: true },
  { key: "max_tokens", label_key: "nimue.entities.ai_model.fields.max_tokens", type: "number", order: 9, default_visible: true },
  { key: "repetition_penalty", label_key: "nimue.entities.ai_model.fields.repetition_penalty", type: "number", order: 10, sortable: false, default_visible: false },
  { key: "sort_order", label_key: "nimue.entities.ai_model.fields.sort_order", type: "number", order: 11, default_visible: false },
  { key: "download_size_mb", label_key: "nimue.entities.ai_model.fields.download_size_mb", type: "number", order: 12, default_visible: true },
  { key: "vram_mb", label_key: "nimue.entities.ai_model.fields.vram_mb", type: "number", order: 13, default_visible: true },
  { key: "is_compatible", label_key: "nimue.entities.ai_model.fields.is_compatible", type: "badge", order: 14, default_visible: true, badge: { values: { true: { label_key: "nimue.entities.ai_model.compatibility.compatible", color: "emerald-300" }, false: { label_key: "nimue.entities.ai_model.compatibility.not_compatible", color: "rose-300" } } } },
  { key: "label_key", label_key: "nimue.entities.ai_model.fields.label_key", type: "text", format: "i18n_key", order: 15, sortable: false, default_visible: false },
  { key: "description_key", label_key: "nimue.entities.ai_model.fields.description_key", type: "text", format: "i18n_key", order: 16, sortable: false, default_visible: false },
  // Harness/process-written fields — ownership truth in the contract
  // (immutable, user-ratified Batch B): the values feed console tooltips,
  // gauges and machine-fit logic through the payloads, but no user surface
  // ever writes them. Hidden by default; the jsonb blobs are narrowed
  // unsortable/unfilterable (ordering/filtering jsonb is noise).
  { key: "test_scores", label_key: "nimue.entities.ai_model.fields.test_scores", type: "text", format: "json", order: 17, sortable: false, filterable: false, default_visible: false, immutable: true },
  { key: "execution_config", label_key: "nimue.entities.ai_model.fields.execution_config", type: "text", format: "json", order: 18, sortable: false, filterable: false, default_visible: false, immutable: true },
  { key: "working_set_mb", label_key: "nimue.entities.ai_model.fields.working_set_mb", type: "number", order: 19, default_visible: false, immutable: true },
  { key: "working_set_source", label_key: "nimue.entities.ai_model.fields.working_set_source", type: "text", order: 20, default_visible: false, immutable: true },
  { key: "working_set_detail", label_key: "nimue.entities.ai_model.fields.working_set_detail", type: "text", format: "json", order: 21, sortable: false, filterable: false, default_visible: false, immutable: true },
  { key: "kv_cache_bytes_per_token", label_key: "nimue.entities.ai_model.fields.kv_cache_bytes_per_token", type: "number", order: 22, default_visible: false, immutable: true },
  { key: "flops_per_token", label_key: "nimue.entities.ai_model.fields.flops_per_token", type: "number", order: 23, default_visible: false, immutable: true },
];

const stickyKeySet = new Set<string>(AI_MODEL_STICKY_COLUMN_KEYS);

/** Canonical `MetaColumn[]`: injects `sticky`.
 *  `order` is declared explicitly per column. */
export const AI_MODEL_LIST_COLUMNS: MetaColumn[] = AI_MODEL_RAW_COLUMNS.map((c) => ({
  ...c,
  ...(stickyKeySet.has(c.key) ? { sticky: true } : {}),
}));






