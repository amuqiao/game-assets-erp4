// Chinese words of the platform's fixed enums (ADR-0011 §1, ADR-0040 §1.6). `DICTS` is the index the coverage test
// checks against openapi.json: every enum schema of the contract is either here, value for value, or listed in
// `NOT_WORDED` with the reason it is never shown as a word.
import type { components } from "@erp4/api-types";
import { type DictEntry, MARK, NEUTRAL } from "./tone.ts";

type Schemas = components["schemas"];
type Dict<E extends string> = Readonly<Record<E, DictEntry>>;

const neutral = (title: string): DictEntry => ({ title, tone: NEUTRAL });

export const COMPONENT_STATUS: Dict<Schemas["ComponentStatus"]> = {
  UP: { title: "正常", tone: { kind: "settled", dot: "success" } },
  DOWN: { title: "故障", tone: { kind: "attention", color: "error" } },
  DISABLED: { title: "未开启", tone: { kind: "settled", dot: "default" } },
};

export const ORIGIN: Dict<Schemas["Origin"]> = { PLATFORM: neutral("平台"), GAME: neutral("游戏") };

export const JOB_KIND: Dict<Schemas["JobKind"]> = {
  PRODUCTION: neutral("产件"),
  BATCH: neutral("批量"),
  COMPOSITE: neutral("组合"),
  OBJECT_ACTION: neutral("对象动作"),
  PLAIN: neutral("普通"),
};

export const JOB_EXECUTION: Dict<Schemas["JobExecution"]> = {
  LEAF: neutral("单步执行"),
  ORCHESTRATED: neutral("编排子 Job"),
};

export const JOB_VISIBILITY: Dict<Schemas["JobVisibility"]> = {
  PUBLIC: neutral("公开"),
  INTERNAL: neutral("内部"),
};

export const ATTRIBUTE_TYPE: Dict<Schemas["AttributeType"]> = {
  STRING: neutral("文本"),
  INTEGER: neutral("整数"),
  DECIMAL: neutral("小数"),
  BOOLEAN: neutral("是否"),
  ENUM: neutral("枚举"),
  LIST: neutral("列表"),
};

export const ATTRIBUTE_ITEM_TYPE: Dict<Schemas["AttributeItemType"]> = {
  STRING: neutral("文本"),
  INTEGER: neutral("整数"),
  DECIMAL: neutral("小数"),
  ENUM: neutral("枚举"),
};

export const AUDIO_TYPE: Dict<Schemas["AudioType"]> = {
  SFX: neutral("音效"),
  MUSIC: neutral("音乐"),
  VOICE: neutral("语音"),
};

/** A measured attribute is a mark (ADR-0035 §2 「实测属性」); a given one is plain. */
export const ATTRIBUTE_SOURCE: Dict<Schemas["AttributeSource"]> = {
  GIVEN: neutral("给定"),
  MEASURED: { title: "实测", tone: MARK },
  PRODUCED: { title: "产件写入", tone: MARK },
};

export const OBJECT_KIND: Dict<Schemas["ObjectKind"]> = {
  ITEM: neutral("件"),
  ALBUM: neutral("册"),
  JOB: neutral("Job"),
  SCHEDULE: neutral("定时生产"),
  PLAY_SHARE: neutral("试玩分享"),
  GRADE_LADDER: neutral("档位阶梯"),
  IMAGE_SETTINGS: neutral("生图设置"),
  TEXT_SETTINGS: neutral("文本模型设置"),
  AUDIO_SETTINGS: neutral("音频设置"),
  AUDIT_SETTINGS: neutral("操作记录设置"),
  PRODUCT: neutral("产品"),
  JOB_TYPE: neutral("Job 类型"),
  PRESET: neutral("预设"),
  PLAYER: neutral("试玩器"),
  GAME: neutral("游戏"),
};

const processing: DictEntry["tone"] = { kind: "attention", color: "processing" };
const failed: DictEntry["tone"] = { kind: "attention", color: "error" };

/** Queued, running and failed need attention; finished and canceled are settled (ADR-0035 §2). */
export const JOB_STATE: Dict<Schemas["JobState"]> = {
  QUEUED: { title: "排队", tone: processing },
  RUNNING: { title: "运行中", tone: processing },
  SUCCEEDED: { title: "已完成", tone: { kind: "settled", dot: "success" } },
  FAILED: { title: "失败", tone: failed },
  CANCELED: { title: "已取消", tone: { kind: "settled", dot: "default" } },
};

export const STEP_STATE: Dict<Schemas["StepState"]> = {
  RUNNING: JOB_STATE.RUNNING,
  SUCCEEDED: JOB_STATE.SUCCEEDED,
  FAILED: JOB_STATE.FAILED,
  CANCELED: JOB_STATE.CANCELED,
};

export const REQUEST_SOURCE: Dict<Schemas["RequestSource"]> = {
  WORKBENCH: neutral("工作台"),
  CLI: neutral("命令行"),
  SCHEDULE: neutral("定时生产"),
  JOB: neutral("Job"),
  STARTUP: neutral("启动"),
  DEV: neutral("开发命令"),
};

export const SCOPE: Dict<Schemas["Scope"]> = { GAME: neutral("本游戏"), PLATFORM: neutral("平台") };

/** A pending cost (provider bill not confirmed) needs attention. */
export const COST_STATUS: Dict<Schemas["CostStatus"]> = {
  CONFIRMED: { title: "已确认", tone: { kind: "settled", dot: "default" } },
  PENDING: { title: "待确认", tone: { kind: "attention", color: "warning" } },
};

export const GRADE_LADDER_SOURCE: Dict<Schemas["GradeLadderSource"]> = {
  CODE: neutral("代码默认"),
  RUNTIME: neutral("运行时设置"),
  NONE: neutral("无阶梯"),
};

/** Both are ordinary states: dot and grey text (ADR-0035 §2). */
export const ALBUM_STATE: Dict<Schemas["AlbumState"]> = {
  DRAFT: { title: "草稿", tone: { kind: "settled", dot: "default" } },
  PUBLISHED: { title: "已发布", tone: { kind: "settled", dot: "success" } },
};

/** A slot the manifest no longer lists stays with its cells until someone removes it (ADR-0042 §10). */
export const SLOT_STATE: Dict<Schemas["SlotState"]> = {
  ACTIVE: { title: "在清单里", tone: { kind: "settled", dot: "success" } },
  STALE: { title: "已不在清单里", tone: { kind: "settled", dot: "default" } },
};

export const ALLOCATION_MODE: Dict<Schemas["AllocationMode"]> = {
  EMPTY_ONLY: neutral("只填空格"),
  ALL: neutral("全部重排"),
};

/** The platform's image providers (ADR-0019 §2): an option, not a state. */
export const IMAGE_PROVIDER: Dict<Schemas["ImageProvider"]> = {
  OPENAI: neutral("OpenAI"),
  FAKE: neutral("假供应商（免费）"),
};

/** The platform's audio providers (ADR-0042 §7): an option, not a state. */
export const AUDIO_PROVIDER: Dict<Schemas["AudioProvider"]> = {
  GEMINI: neutral("Gemini"),
  FAKE: neutral("假供应商（免费）"),
};

/** The platform's text providers (ADR-0019 §11): an option, not a state. */
export const TEXT_PROVIDER: Dict<Schemas["TextProvider"]> = {
  OPENAI: neutral("OpenAI"),
  FAKE: neutral("假供应商（免费）"),
};

/** A player's use and a share's purpose (ADR-0029). */
export const PLAYER_USE: Dict<Schemas["PlayerUse"]> = { PLAY: neutral("试玩"), PREVIEW: neutral("预览") };

/** All three are ordinary or final states: dot and grey text (ADR-0035 §2). */
export const PLAY_SHARE_STATE: Dict<Schemas["PlayShareState"]> = {
  ACTIVE: { title: "有效", tone: { kind: "settled", dot: "success" } },
  EXPIRED: { title: "已过期", tone: { kind: "settled", dot: "default" } },
  REVOKED: { title: "已撤销", tone: { kind: "settled", dot: "default" } },
};

/** A user schedule or one the code declares (system: read-only, ADR-0017 §1). */
export const SCHEDULE_ORIGIN: Dict<Schemas["ScheduleOrigin"]> = { USER: neutral("用户"), SYSTEM: neutral("系统") };

/** Paused needs attention; active, expired and done are normal or final (ADR-0035 §2). */
export const SCHEDULE_STATE: Dict<Schemas["ScheduleState"]> = {
  ACTIVE: { title: "启用", tone: { kind: "settled", dot: "success" } },
  PAUSED: { title: "已暂停", tone: { kind: "attention", color: "warning" } },
  EXPIRED: { title: "已过期未响", tone: { kind: "settled", dot: "default" } },
  DONE: { title: "已完成", tone: { kind: "settled", dot: "default" } },
};

export const SCHEDULE_PAUSE_REASON: Dict<Schemas["SchedulePauseReason"]> = {
  MANUAL: neutral("手动暂停"),
  CONSECUTIVE_FAILURES: neutral("连续 3 次失败"),
  CONDITION_ERROR: neutral("条件无法判定"),
  DEFINITION_INVALID: neutral("Job 定义已失效"),
};

/** What one ring did (ADR-0017 §2): refused, missed and paused need attention. */
export const SCHEDULE_RUN_OUTCOME: Dict<Schemas["ScheduleRunOutcome"]> = {
  SUBMITTED: { title: "已提交", tone: { kind: "settled", dot: "success" } },
  SKIPPED_RUNNING: { title: "上次未完，跳过", tone: { kind: "settled", dot: "default" } },
  CONDITION_FALSE: { title: "条件不成立", tone: { kind: "settled", dot: "default" } },
  REJECTED: { title: "受理被拒", tone: failed },
  MISSED: { title: "错过", tone: { kind: "attention", color: "warning" } },
  PAUSED: { title: "已暂停", tone: { kind: "attention", color: "warning" } },
  EXPIRED: { title: "已过期未响", tone: { kind: "settled", dot: "default" } },
};

/** A schedule's marks that are not enums of the contract: a system schedule past due, a ring run by hand (ADR-0017). */
export const SCHEDULE_MARKS = {
  overdue: { title: "超期", tone: { kind: "attention", color: "warning" } },
  manual: { title: "立即执行", tone: MARK },
} as const satisfies Readonly<Record<string, DictEntry>>;

export const TRASH_KIND: Dict<Schemas["TrashKind"]> = { ITEM: neutral("件"), ALBUM: neutral("册") };

/** The platform's audited write actions (ADR-0021 §1): the words of the operation log. */
export const AUDIT_ACTION: Dict<Schemas["AuditAction"]> = {
  JOB_SUBMIT: neutral("提交 Job"),
  JOB_RETRY: neutral("重试 Job"),
  JOB_CANCEL: neutral("取消 Job"),
  JOB_SET_HANDLED: neutral("标记 Job 已处理"),
  ITEM_CREATE: neutral("产出件"),
  ITEM_IMPORT: neutral("导入件"),
  ITEM_DELETE: neutral("删除件"),
  ITEM_RESTORE: neutral("恢复件"),
  ITEM_PURGE: neutral("永久清除件"),
  ITEM_CLEAR: neutral("清空产品的件"),
  MODEL_BAKE_IMPORT: neutral("登记模型烘焙图"),
  MODEL_RENDER_COVER_SET: neutral("设置模型封面"),
  RENDER_PRESETS_SAVE: neutral("保存渲染预设"),
  GRADE_LADDER_SAVE: neutral("保存档位阶梯"),
  GRADE_LADDER_RESET: neutral("阶梯回到代码默认"),
  IMAGE_SETTINGS_UPDATE: neutral("修改生图设置"),
  TEXT_SETTINGS_UPDATE: neutral("修改文本模型设置"),
  AUDIO_WORKSPACE_SAVE: neutral("保存音频工作台"),
  AUDIO_SETTINGS_UPDATE: neutral("修改音频设置"),
  ALBUM_CREATE: neutral("新建册"),
  ALBUM_RENAME: neutral("册改名"),
  ALBUM_SET_SLOTS: neutral("设置册位"),
  ALBUM_APPLY_MANIFEST: neutral("应用槽位清单"),
  ALBUM_MIGRATE_EXPORTER: neutral("交付导出器迁到素材包"),
  ALBUM_SET_CELLS: neutral("编辑格"),
  ALBUM_PUBLISH: neutral("发布册"),
  ALBUM_WITHDRAW: neutral("撤回册"),
  ALBUM_COPY: neutral("复制册"),
  ALBUM_APPLY_PLAN: neutral("应用分配方案"),
  ALBUM_DELETE: neutral("删除册"),
  ALBUM_RESTORE: neutral("恢复册"),
  ALBUM_PURGE: neutral("永久清除册"),
  SCHEDULE_CREATE: neutral("新建定时"),
  SCHEDULE_UPDATE: neutral("修改定时"),
  SCHEDULE_DELETE: neutral("删除定时"),
  SCHEDULE_PAUSE: neutral("暂停定时"),
  SCHEDULE_RESUME: neutral("恢复定时"),
  SCHEDULE_TRIGGER: neutral("立即执行定时"),
  PLAY_SHARE_CREATE: neutral("创建试玩分享"),
  PLAY_SHARE_REVOKE: neutral("撤销试玩分享"),
  AUDIT_SETTINGS_UPDATE: neutral("修改操作记录保留期"),
  PRODUCT_SYNC: neutral("同步产品声明"),
  PRODUCT_RECHECK: neutral("按新代码重校产品"),
  PRODUCT_APPLY: neutral("确认并执行产品变更"),
  GAME_RETIRED: neutral("游戏下线"),
  GAME_UPGRADE: neutral("游戏数据升级"),
};

/** `ProductPlanKind` (ADR-0043 §3): what waits on a product. */
export const PLAN_KIND: Dict<Schemas["ProductPlanKind"]> = {
  IMPACT: { title: "影响旧件", tone: failed },
  RENAME: { title: "改名", tone: failed },
  DELETE: { title: "删除产品", tone: failed },
};

/** `ProductChangeCategory`: how one difference of a plan entry is classified (ADR-0043 §3). */
export const PRODUCT_CHANGE_CATEGORY: Dict<Schemas["ProductChangeCategory"]> = {
  LOSSLESS: neutral("无损"),
  IMPACT: neutral("影响旧件"),
  RENAME: neutral("改名"),
  DELETE: neutral("删除"),
};

/** `ProductChangeRecordCategory`: what a change that took effect was (ADR-0043 §1). */
export const PRODUCT_CHANGE_RECORD_CATEGORY: Dict<Schemas["ProductChangeRecordCategory"]> = {
  REGISTER: neutral("登记"),
  LOSSLESS: neutral("无损生效"),
  IMPACT: neutral("影响旧件"),
  RENAME: neutral("改名"),
  DELETE: neutral("删除产品"),
};

export const AUDIT_EXPORT_FORMAT: Dict<Schemas["AuditExportFormat"]> = { CSV: neutral("CSV"), JSON: neutral("JSON") };

/** What an entry of an allocation plan does to its cell (not an enum of the contract: read from the entry). */
export const ASSIGNMENT_KIND = {
  replace: neutral("替换"),
  fill: neutral("新填"),
  empty: neutral("留空"),
} as const satisfies Readonly<Record<string, DictEntry>>;

/** Why a cell write or a plan application conflicted (the `conflicts[]` of a 409, located to the cell). */
export const CELL_CONFLICT_REASON: Dict<Schemas["CellConflictReason"]> = {
  CELL_ITEM_CHANGED: { title: "格里的件已变化", tone: failed },
  CELL_NOT_FOUND: { title: "格已不存在", tone: failed },
  ITEM_NOT_ELIGIBLE: { title: "件不能放进这一格", tone: failed },
  ITEM_ALREADY_IN_ALBUM: { title: "件已在本册的其他格里", tone: failed },
  PRODUCT_MISMATCH: { title: "件不是这一格要的产品", tone: failed },
  ITEM_DELETED: { title: "件已删除", tone: failed },
  PRODUCT_FROZEN: { title: "这一格的产品已冻结，待确认变更", tone: failed },
  CELL_SPEC_MISMATCH: { title: "件不满足册位的条件", tone: failed },
};

/**
 * `RefKind` (ADR-0040 §1.6): Job inputs and the `x-ref.kind` inside Job parameter schemas, which are opaque in OpenAPI,
 * so it is indexed by plain strings.
 */
export const REF_KIND: Readonly<Record<string, DictEntry>> = {
  ITEM: neutral("引用件"),
  GRADE: neutral("引用档位"),
  IMAGE_EVIDENCE: neutral("引用图片证据"),
  AUDIO_EVIDENCE: neutral("引用音频证据"),
};

/**
 * The reserved grade values (ADR-0023 §4). Grade ids are game data, not an OpenAPI enum, so this is outside the index;
 * a game's own grades take their titles from the ladder (L2).
 */
export const RESERVED_GRADES: Readonly<Record<string, DictEntry>> = {
  UNGRADED: { title: "未分级", tone: { kind: "grade", graded: false } },
  PENDING: { title: "待判定", tone: { kind: "grade", graded: false } },
};

/** An item's marks and states that are not enums of the contract (ADR-0035 §2). */
export const ITEM_MARKS = {
  recommended: { title: "推荐", tone: MARK },
  deleted: { title: "在回收站", tone: { kind: "attention", color: "warning" } },
} as const satisfies Readonly<Record<string, DictEntry>>;

/** A Job's output marks (ADR-0035 §2): recommended is a mark; meeting the target grade or not (`matched`). */
export const OUTPUT_MARKS = {
  recommended: ITEM_MARKS.recommended,
  matched: { title: "达标", tone: MARK },
  unmatched: { title: "未达标", tone: NEUTRAL },
  fromPreset: { title: "来自预设", tone: MARK },
} as const satisfies Readonly<Record<string, DictEntry>>;

/**
 * The parameters the platform reserves in every production type's schema (ADR-0025): games declare them without a
 * title, so their words live here. Other parameters take their schema `title`.
 */
export const RESERVED_PARAMS: Readonly<Record<string, string>> = {
  preference: "偏好",
  recommend: "推荐数量",
  target_grade: "目标档位",
};

/**
 * The steps the engine and the production module run themselves (ADR-0014 §3, modules/production): shown in Chinese and
 * de-emphasised; a game's own steps (`draft`, `settle`…) keep the names the game gave them. Null for a game step.
 */
export function platformStepTitle(name: string): string | null {
  if (name === "start") return "开始";
  if (name === "succeed") return "登记成功";
  if (name === "fail") return "登记失败";
  if (name === "production.store") return "保存原件";
  const execute = /^execute#(\d+)$/.exec(name);
  if (execute) return execute[1] === "1" ? "执行" : `执行（第 ${execute[1]} 次）`;
  const entry = (key: string) => {
    const match = /^entry:(\d+)$/.exec(key);
    return match ? `第 ${Number(match[1]) + 1} 条` : key;
  };
  if (name.startsWith("submit:")) return `提交子 Job ${entry(name.slice("submit:".length))}`;
  if (name.startsWith("await:")) return `等待子 Job（${name.slice("await:".length).split(",").length} 个）`;
  return null;
}

/** The index: OpenAPI enum schema name → its dictionary. */
export const DICTS: Readonly<Record<string, Readonly<Record<string, DictEntry>>>> = {
  ComponentStatus: COMPONENT_STATUS,
  Origin: ORIGIN,
  JobKind: JOB_KIND,
  JobExecution: JOB_EXECUTION,
  JobVisibility: JOB_VISIBILITY,
  AttributeType: ATTRIBUTE_TYPE,
  AttributeItemType: ATTRIBUTE_ITEM_TYPE,
  AttributeSource: ATTRIBUTE_SOURCE,
  AudioType: AUDIO_TYPE,
  ObjectKind: OBJECT_KIND,
  JobState: JOB_STATE,
  StepState: STEP_STATE,
  RequestSource: REQUEST_SOURCE,
  Scope: SCOPE,
  CostStatus: COST_STATUS,
  GradeLadderSource: GRADE_LADDER_SOURCE,
  RefKind: REF_KIND,
  AlbumState: ALBUM_STATE,
  SlotState: SLOT_STATE,
  AllocationMode: ALLOCATION_MODE,
  CellConflictReason: CELL_CONFLICT_REASON,
  ImageProvider: IMAGE_PROVIDER,
  TextProvider: TEXT_PROVIDER,
  AudioProvider: AUDIO_PROVIDER,
  PlayerUse: PLAYER_USE,
  PlayShareState: PLAY_SHARE_STATE,
  ScheduleOrigin: SCHEDULE_ORIGIN,
  ScheduleState: SCHEDULE_STATE,
  SchedulePauseReason: SCHEDULE_PAUSE_REASON,
  ScheduleRunOutcome: SCHEDULE_RUN_OUTCOME,
  TrashKind: TRASH_KIND,
  AuditAction: AUDIT_ACTION,
  ProductPlanKind: PLAN_KIND,
  ProductChangeCategory: PRODUCT_CHANGE_CATEGORY,
  ProductChangeRecordCategory: PRODUCT_CHANGE_RECORD_CATEGORY,
  AuditExportFormat: AUDIT_EXPORT_FORMAT,
};

/** Enum schemas that are never shown as words, and why. */
export const NOT_WORDED: Readonly<Record<string, string>> = {
  AppearanceIcon: "mapped to an icon, not a word (ADR-0011 §2)",
  AppearanceColor: "mapped to a category colour slot (ADR-0035 §2)",
  SortOrder: "a request value of item queries; sorting shows as the table's sort indicator",
  CountGroupBy: "a request value of item counts, never shown",
};
