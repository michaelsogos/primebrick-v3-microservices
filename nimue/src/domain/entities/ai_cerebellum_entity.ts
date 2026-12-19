/**
 * `ai_cerebellum` — per-assistant tuning presets for AI models.
 *
 * The "cerebellum" (cervelletto) fine-tunes a model for a specific AI
 * assistant. Each row binds (assistant_key, model_id, name) to a set of
 * OPTIONAL overrides: NULL columns mean "inherit the ai_models default".
 *
 * Resolution rule (FE): when an assistant loads a model, it looks up the
 * enabled cerebellum rows for (assistant_key, model_id); the selected row's
 * non-NULL values override the model defaults, NULLs inherit.
 *
 * The assistant's dedicated tuning for a model variant is auto-selected on
 * open — the (assistant_key, model_id, dtype) triple is unique, so at most
 * one enabled row exists per triple. There is no per-cerebellum "default" —
 * the defaults live on the model (`ai_models`), cerebellum rows are only
 * overrides.
 *
 * `name` is server-owned: the assistant display-name i18n key derived
 * from `assistant_key` (`app.smart.<assistant_key>.nimue.cerebellum_name`),
 * overwritten by the service on every write — never client-authored.
 *
 * `test_scores` stores per-tuning measurements keyed by test case so the
 * harness can rank tunings independently of the model-level scores.
 *
 * The table lives in the `nimue` schema — owned exclusively by this service.
 */

import type { UUID, IExposableEntity } from "@primebrick/dal-pg";
import {
  Column,
  Entity,
  Key,
  Unique,
  UniqueIndex,
  AuditTrail,
  EntityBase,
  Auditable,
  Deletable,
} from "@primebrick/dal-pg";
import { Cached } from "@primebrick/sdk";
import { ExecutionConfig, type AiTestScore } from "../jsonb-contracts.js";

@Entity("ai_cerebellum")
@AuditTrail()
@UniqueIndex({ name: "ai_cerebellum_assistant_model_dtype_uq", nullsNotDistinct: true, aliveOnly: false })
@UniqueIndex({ name: "ai_cerebellum_one_default_per_assistant_uq", where: "is_default" })
@Cached(300_000) // 5 min TTL — reference data, changes rarely
export class AiCerebellumEntity
  extends Deletable(Auditable(EntityBase))
  implements IExposableEntity {
  @Key()
  @Column({ pgType: "uuid" })
  uuid: UUID;

  /** Assistant identifier (e.g. `regex`, `json_config`).
   *  Composite unique (assistant_key, model_id, dtype) — non-partial: a
   *  soft-deleted twin conflicts too and must be restored, never
   *  duplicated (DAL raises ERR05 with the row uuid). */
  @Unique("ai_cerebellum_assistant_model_dtype_uq", 0)
  @Unique("ai_cerebellum_one_default_per_assistant_uq", 0)
  @Column({ length: 60, nullable: false })
  assistant_key: string;

  /** FK → ai_models.model_id (business key part of the model variant). */
  @Unique("ai_cerebellum_assistant_model_dtype_uq", 1)
  @Column({ length: 100, nullable: false })
  model_id: string;

  /** Model variant dtype (e.g. `q4f16`) — mandatory: a cerebellum binding is
   *  to a (model_id, dtype) catalog variant, dtype is identity here, never an
   *  inherited/optional tuning value. Mirrors ai_models.dtype; the runtime key
   *  is `<model_id>#<dtype>` (modelVariantKey()). */
  @Unique("ai_cerebellum_assistant_model_dtype_uq", 2)
  @Column({ length: 20, nullable: false })
  dtype: string;

  /** Assistant display-name i18n key — server-derived from `assistant_key`
   *  on every write, never client-authored. */
  @Column({ length: 80, nullable: false })
  name: string;

  /** Optional i18n key for the tuning description/hint. */
  @Column({ length: 200, nullable: true })
  description_key?: string;

  /** NULL = inherit ai_models.enable_thinking. */
  @Column({ pgType: "boolean", nullable: true })
  enable_thinking?: boolean;

  /** NULL = inherit ai_models.temperature. */
  @Column({ pgType: "float8", nullable: true })
  temperature?: number;

  /** NULL = inherit ai_models.top_p. */
  @Column({ pgType: "float8", nullable: true })
  top_p?: number;

  /** NULL = inherit ai_models.max_tokens. */
  @Column({ pgType: "integer", nullable: true })
  max_tokens?: number;

  /** NULL = inherit ai_models.repetition_penalty. */
  @Column({ pgType: "float8", nullable: true })
  repetition_penalty?: number;

  /** Partial execution-config override — merged over ai_models.execution_config.
   *  NULL = inherit the whole execution_config. */
  @Column({ jsType: ExecutionConfig, nullable: true })
  execution_config?: ExecutionConfig;

  /** Per-tuning test measurements keyed by test case. JSONB — same shape as
   *  ai_models.test_scores, kept separate so tuning scores never overwrite
   *  model-level scores. */
  @Column({ pgType: "jsonb", nullable: true })
  test_scores?: Record<string, AiTestScore>;

  /** Visual recommendation badge ('RECOMMENDED' | 'NOT_RECOMMENDED' | NULL).
   *  Purely cosmetic — does NOT affect selection or execution. */
  @Column({ length: 20, nullable: true })
  recommendation?: string;

  /** Per-assistant compatibility: true by default (a new tuning is born
   *  compatible so it can be tested); set false only after empirical
   *  evidence proves this (assistant, model, dtype) combo broken. The
   *  assistant picker hides models whose cerebellum row for that
   *  assistant is incompatible. */
  @Column({ pgType: "boolean", nullable: false, defaultSql: "true" })
  is_compatible: boolean;

  /** Per-assistant default model: at most one row per assistant_key
   *  (partial unique index). When set, the assistant panel loads this
   *  model instead of the global `ai_assistant_model` config fallback. */
  @Column({ pgType: "boolean", nullable: false, defaultSql: "false" })
  is_default: boolean;







}
