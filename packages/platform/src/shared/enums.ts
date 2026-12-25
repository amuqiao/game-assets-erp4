// Platform enums owned by the foundation (ADR-0040 §1.6). Each is a const tuple plus its union type, so a zod enum and
// the OpenAPI `enum` come from the same list. Enums owned by a module (JobState, AlbumState...) live in its contract.

/** Who started a request or a Job (ADR-0021 §2); shared by Jobs and audit records. */
export const REQUEST_SOURCES = ["WORKBENCH", "CLI", "SCHEDULE", "JOB", "STARTUP", "DEV"] as const;
export type RequestSource = (typeof REQUEST_SOURCES)[number];

/** Values a client may declare in `X-Client` on write requests (ADR-0039 §1); each is also a `RequestSource`. */
export const CLIENT_KINDS = ["WORKBENCH", "CLI"] as const satisfies readonly RequestSource[];
export type ClientKind = (typeof CLIENT_KINDS)[number];

/** Field-level problem codes in `errors[].code` (ADR-0008 §1). */
export const FIELD_ERROR_CODES = [
  "REQUIRED",
  "TYPE_MISMATCH",
  "OUT_OF_RANGE",
  "TOO_LONG",
  "TOO_SHORT",
  "PATTERN_MISMATCH",
  "UNKNOWN_FIELD",
  "UNKNOWN_ATTRIBUTE",
  "NOT_ALLOWED",
  "DUPLICATE",
  "REF_NOT_FOUND",
  "REF_PRODUCT_MISMATCH",
] as const;
export type FieldErrorCode = (typeof FIELD_ERROR_CODES)[number];

/** Kinds of objects named by `ObjectRef` (holders, audit records, config issues). */
export const OBJECT_KINDS = [
  "ITEM",
  "ALBUM",
  "JOB",
  "SCHEDULE",
  "PLAY_SHARE",
  "GRADE_LADDER",
  "IMAGE_SETTINGS",
  "TEXT_SETTINGS",
  "AUDIO_SETTINGS",
  "AUDIT_SETTINGS",
  "PRODUCT",
  "JOB_TYPE",
  "PRESET",
  "PLAYER",
  "GAME",
] as const;
export type ObjectKind = (typeof OBJECT_KINDS)[number];

/** Who declared a registered thing: a platform module or the game (ADR-0040 §1.6 `Origin`). */
export const ORIGINS = ["PLATFORM", "GAME"] as const;
export type Origin = (typeof ORIGINS)[number];

/** A component's health in the system status (ADR-0022 §4); `DISABLED` = not turned on. */
export const COMPONENT_STATUSES = ["UP", "DOWN", "DISABLED"] as const;
export type ComponentStatus = (typeof COMPONENT_STATUSES)[number];

/** Whether a record belongs to a game or to the platform (`game_id` empty). */
export const SCOPES = ["GAME", "PLATFORM"] as const;
export type Scope = (typeof SCOPES)[number];

/** The closed set of audited write actions (ADR-0021 §1); games add none. */
export const AUDIT_ACTIONS = [
  "JOB_SUBMIT",
  "JOB_RETRY",
  "JOB_CANCEL",
  "JOB_SET_HANDLED",
  "ITEM_CREATE",
  "ITEM_IMPORT",
  "ITEM_REVIEW",
  "ITEM_DELETE",
  "ITEM_RESTORE",
  "ITEM_PURGE",
  "ITEM_CLEAR",
  "MODEL_BAKE_IMPORT",
  "MODEL_RENDER_COVER_SET",
  "RENDER_PRESETS_SAVE",
  "AUDIO_WORKSPACE_SAVE",
  "GRADE_LADDER_SAVE",
  "GRADE_LADDER_RESET",
  "IMAGE_SETTINGS_UPDATE",
  "TEXT_SETTINGS_UPDATE",
  "AUDIO_SETTINGS_UPDATE",
  "ALBUM_CREATE",
  "ALBUM_RENAME",
  "ALBUM_SET_SLOTS",
  "ALBUM_APPLY_MANIFEST",
  "ALBUM_MIGRATE_EXPORTER",
  "ALBUM_SET_CELLS",
  "ALBUM_PUBLISH",
  "ALBUM_WITHDRAW",
  "ALBUM_COPY",
  "ALBUM_APPLY_PLAN",
  "ALBUM_DELETE",
  "ALBUM_RESTORE",
  "ALBUM_PURGE",
  "SCHEDULE_CREATE",
  "SCHEDULE_UPDATE",
  "SCHEDULE_DELETE",
  "SCHEDULE_PAUSE",
  "SCHEDULE_RESUME",
  "SCHEDULE_TRIGGER",
  "PLAY_SHARE_CREATE",
  "PLAY_SHARE_REVOKE",
  "AUDIT_SETTINGS_UPDATE",
  "PRODUCT_SYNC",
  "PRODUCT_RECHECK",
  "PRODUCT_APPLY",
  "GAME_RETIRED",
  "GAME_UPGRADE",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** Why a cell write or a plan application conflicted (ADR-0040 §1.5 `CellConflict`). */
export const CELL_CONFLICT_REASONS = [
  "CELL_ITEM_CHANGED",
  "CELL_NOT_FOUND",
  "ITEM_NOT_ELIGIBLE",
  "ITEM_ALREADY_IN_ALBUM",
  "PRODUCT_MISMATCH",
  "ITEM_DELETED",
  "PRODUCT_FROZEN",
  "CELL_SPEC_MISMATCH",
] as const;
export type CellConflictReason = (typeof CELL_CONFLICT_REASONS)[number];
