// Closed sets games declare against (ADR-0023, ADR-0027, ADR-0040 §1.6). Const tuples plus their union types: the
// host validates declarations against the same lists the OpenAPI enums are generated from.

export const ATTRIBUTE_TYPES = ["STRING", "INTEGER", "DECIMAL", "BOOLEAN", "ENUM", "LIST"] as const;
export type AttributeType = (typeof ATTRIBUTE_TYPES)[number];

export const ATTRIBUTE_ITEM_TYPES = ["STRING", "INTEGER", "DECIMAL", "ENUM"] as const;
export type AttributeItemType = (typeof ATTRIBUTE_ITEM_TYPES)[number];

/**
 * `GIVEN`: set by whoever made the item; `MEASURED`: computed from the content; `PRODUCED`: written by the producing
 * Job (a fact of how it was made, such as the model; optional, read-only for clients, never backfilled; ADR-0023 §1).
 */
export const ATTRIBUTE_SOURCES = ["GIVEN", "MEASURED", "PRODUCED"] as const;
export type AttributeSource = (typeof ATTRIBUTE_SOURCES)[number];

export const CONDITION_OPS = ["EXISTS", "EQ", "IN", "NOT_IN", "RANGE", "CONTAINS", "LENGTH"] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];

export const APPEARANCE_ICONS = [
  "PICTURE",
  "FILE_TEXT",
  "APPSTORE",
  "BUILD",
  "TROPHY",
  "STAR",
  "CROWN",
  "FIRE",
  "THUNDERBOLT",
  "EXPERIMENT",
  "CAR",
  "GIFT",
  "SOUND",
] as const;
export type AppearanceIcon = (typeof APPEARANCE_ICONS)[number];

export const APPEARANCE_COLORS = ["CYAN", "PURPLE", "MAGENTA", "GEEKBLUE", "LIME", "ORANGE"] as const;
export type AppearanceColor = (typeof APPEARANCE_COLORS)[number];

/** `x-ref.kind` in parameter schemas. */
export const REF_KINDS = ["ITEM", "GRADE", "IMAGE_EVIDENCE", "AUDIO_EVIDENCE"] as const;
export type RefKind = (typeof REF_KINDS)[number];

export const PLAYER_USES = ["PLAY", "PREVIEW"] as const;
export type PlayerUse = (typeof PLAYER_USES)[number];

export const JOB_EXECUTIONS = ["LEAF", "ORCHESTRATED"] as const;
export type JobExecution = (typeof JOB_EXECUTIONS)[number];

export const JOB_VISIBILITIES = ["PUBLIC", "INTERNAL"] as const;
export type JobVisibility = (typeof JOB_VISIBILITIES)[number];

/** Kinds a game may declare; `OBJECT_ACTION` types belong to platform modules (ADR-0010 §2). */
export const GAME_JOB_KINDS = ["PRODUCTION", "BATCH", "COMPOSITE", "PLAIN"] as const;
export type GameJobKind = (typeof GAME_JOB_KINDS)[number];

/**
 * 游戏 Job 类型可以声明的平台队列（ADR-0015 §3、ADR-0027 §2，agent 裁决，B2）。不声明时叶子用默认叶子队列、编排用
 * 编排队列、批量用批量队列；`jobs.compute` 是 CPU 队列，给调用 `ctx.compute` 的叶子用，并发等于线程池线程数；
 * `jobs.compute_orchestration` 给子 Job 主要是 CPU 叶子的编排用（如出关），只收编排，并发是线程数的 2 倍，超出的编排在
 * 根排队阶段等（排队不计时，ADR-0015 §3，M7）。
 */
export const GAME_QUEUES = ["jobs.compute", "jobs.compute_orchestration"] as const;
export type GameQueue = (typeof GAME_QUEUES)[number];

export const BATCH_SELECTS = ["ALL", "MATCHED"] as const;
export type BatchSelect = (typeof BATCH_SELECTS)[number];

export const REPORT_BLOCK_KINDS = [
  "METRIC",
  "TABLE",
  "LIST",
  "CHART",
  "IMAGES",
  "AUDIO",
  "HEATMAP",
  "SECTION",
] as const;
export type ReportBlockKind = (typeof REPORT_BLOCK_KINDS)[number];

/** What a HEATMAP block is, for the workbench to place it (ADR-0042 §12): a platform enum, not a game's block name. */
export const HEATMAP_VIEWS = ["SPECTROGRAM"] as const;
export type HeatmapView = (typeof HEATMAP_VIEWS)[number];

export const CHART_AXIS_SCALES = ["NUMBER", "PERCENT", "CATEGORY"] as const;
export type ChartAxisScale = (typeof CHART_AXIS_SCALES)[number];

export const CHART_MARKS = ["LINE", "POINT", "BAR"] as const;
export type ChartMark = (typeof CHART_MARKS)[number];

export const CHART_EMPHASES = ["NORMAL", "MUTED", "HIGHLIGHT"] as const;
export type ChartEmphasis = (typeof CHART_EMPHASES)[number];

/** Media type of a `ReportDocument` attachment (ADR-0023 §2). */
export const REPORT_MEDIA_TYPE = "application/vnd.erp4.report+json";

/** Grade ids the platform reserves: not graded, and pending while a runtime ladder is invalid (ADR-0023 §4). */
export const RESERVED_GRADE_IDS = ["UNGRADED", "PENDING"] as const;

/**
 * Parameter keys the platform adds to production and batch Jobs; a game's own parameters may not use them (ADR-0025 §1;
 * `recommend` is the ranking batch's, ADR-0015 §7).
 */
export const RESERVED_PARAM_KEYS = ["preference", "target_grade", "recommend"] as const;

/** Which cells an allocation fills: the empty ones, or every cell (ADR-0026 §3). */
export const ALLOCATION_MODES = ["EMPTY_ONLY", "ALL"] as const;
export type AllocationMode = (typeof ALLOCATION_MODES)[number];
