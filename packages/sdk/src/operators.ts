// The other game declarations (ADR-0025 §4–§5, ADR-0026, ADR-0029, ADR-0017): presets, preferences, allocators,
// exporters, players and system schedules. Functions are pure and deterministic (ADR-0028).
import type { AttributeValues } from "./attributes.ts";
import type { CurveDeclaration } from "./curves.ts";
import type { AllocationMode, PlayerUse } from "./enums.ts";
import type { Condition, ItemMedia } from "./products.ts";

export interface PresetDeclaration {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly job_type: string;
  readonly params: Readonly<Record<string, unknown>>;
  /** Top-level parameter keys the user fills in; they may be missing from `params`. */
  readonly fill?: readonly string[];
}

export interface RankedCandidate {
  readonly index: number;
  readonly attributes: AttributeValues;
}

/** Ranks a production's outputs; the first `recommend` are recommended. */
export interface PreferenceDeclaration {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** The candidates' indexes, best first; every index exactly once. */
  rank(candidates: readonly RankedCandidate[]): readonly number[];
}

export interface AllocationCandidate {
  readonly item_id: string;
  readonly product: string;
  readonly attributes: AttributeValues;
  readonly grade: string;
  /** 来源去重分配器请求的单件来源。 */
  readonly source_item_id?: string;
  readonly recommended: boolean;
  /** RFC 3339 UTC. */
  readonly created_at: string;
}

/** A cell as an allocator sees it: its product, what it holds now and whether this allocation fills it. */
export interface AllocationCell {
  readonly cell_id: string;
  readonly product: string;
  readonly item_id: string | null;
  /**
   * Whether this allocator fills the cell: `EMPTY_ONLY` makes the empty cells of its products targets, `ALL` every
   * cell of its products; cells of deactivated products are never targets (the platform writes their empty reason).
   */
  readonly target: boolean;
}

/**
 * What an allocator receives (ADR-0026 §3): every cell of the album in album order (slots in order, cells in order),
 * targets marked, the mode, and the candidates the platform read for it — items of the album are left out under
 * `EMPTY_ONLY` and included under `ALL`. A slot carries its name and the conditions its spec asks of an item (computed
 * from the spec, empty for a slot without one): an item the allocator gives a cell must satisfy them (M12).
 */
export interface AllocationInput {
  readonly mode: AllocationMode;
  readonly slots: readonly {
    readonly slot_id: string;
    readonly name: string;
    readonly conditions: readonly Condition[];
    /** 已由平台按该册位硬条件筛出的候选，只有来源去重分配器使用。 */
    readonly candidate_ids?: readonly string[];
    readonly cells: readonly AllocationCell[];
  }[];
  readonly candidates: readonly AllocationCandidate[];
}

/** Why a target stays empty: business wording shown as is (ADR-0041 准入第 3 条例外). */
export interface EmptyReason {
  readonly code: string;
  readonly message: string;
}

/**
 * What an allocator returns: **exactly one** assignment for every target cell — an item of the candidates, or `null`
 * with the reason it stays empty — and nothing for any other cell. A missing or extra cell, a repeated cell or item,
 * or an item that is not a candidate fails the Job with ALLOCATION_RESULT_INVALID; the platform then normalises the
 * plan (keeping an item in its own cell is no change) and checks it against the album as it will be after applying.
 */
export interface AllocationOutput {
  readonly assignments: readonly {
    readonly cell_id: string;
    readonly item_id: string | null;
    readonly empty_reason: EmptyReason | null;
  }[];
}

/** Fills an album's cells from candidates (the result is a plan, applied after preview, ADR-0026 §3). */
export interface AllocatorDeclaration {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly products: readonly string[];
  /** The default allocator for its products. */
  readonly default?: boolean;
  /** 按册位条件读取不同单件来源的候选，已选来源在只填空格模式排除。 */
  readonly distinct_source?: {
    readonly product: string;
    readonly role: string;
    /** 按证据挑选时，先按原件摘要和这些属性分组，只让每组最新记录参加筛选。 */
    readonly latest_by_content?: readonly string[];
  };
  /**
   * The curves it allocates along (set by `curveAllocator`, not written by hand): the platform derives the candidate
   * selectors from them, and assembly checks the grades they name are in the products' `default_grades`.
   */
  readonly curves?: readonly CurveDeclaration[];
  allocate(input: AllocationInput): AllocationOutput;
}

/** A direct source of a snapshot item: `item_id` names an entry of `ExportSnapshot.sources`. */
export interface ExportSnapshotSource {
  readonly role: string;
  /** The order within a many-role; null for a single role. */
  readonly position: number | null;
  readonly item_id: string;
}

export interface ExportSnapshotItem {
  readonly bake_output?: Readonly<Record<string, unknown>>;
  readonly item_id: string;
  readonly product: string;
  /** The value of the product's title attribute. */
  readonly title: string;
  readonly attributes: AttributeValues;
  readonly grade: string;
  readonly recommended: boolean;
  readonly content: Uint8Array;
  readonly media_type: string;
  /** Hex SHA-256 of `content`. */
  readonly sha256: string;
  /** What the platform read from the content for delivery (ADR-0044 §5); never an item attribute. */
  readonly media: ItemMedia;
  /** Its direct sources, in role then position order; each is in the snapshot's `sources`. */
  readonly sources: readonly ExportSnapshotSource[];
}

export interface ExportSnapshot {
  readonly album: {
    readonly id: string;
    /** The game the album belongs to (the pack header's `game_id`, ADR-0044 §3). */
    readonly game_id: string;
    readonly name: string;
    readonly revision: number;
    readonly published_at: string;
    /** The album's delivery exporter (fixed at creation; `zip` is the platform's). */
    readonly exporter: string;
    /** The format of this export: the delivery exporter, or another one as a projection. */
    readonly format: string;
    /** The slot manifest the album is bound to and its digest (ERP4 computes it); null: not bound. */
    readonly manifest: {
      readonly game_id: string;
      readonly pack: string;
      readonly contract_digest?: string;
      readonly digest: string;
    } | null;
  };
  readonly slots: readonly {
    readonly slot_id: string;
    readonly name: string;
    /** Which object of the game the slot's item is for (ADR-0044 §4); the name unless a manifest said otherwise. */
    readonly target: string;
    /** The part name of a multi-file assembly, or null. */
    readonly part: string | null;
    /** The rotation number within `(target, part)`, from 1. */
    readonly variant: number;
    /** The slot's delivery spec as the manifest gave it; null: none. */
    readonly spec: Readonly<Record<string, unknown>> | null;
    readonly state: "ACTIVE" | "STALE";
    readonly title: string | null;
    readonly cells: readonly { readonly cell_id: string; readonly item: ExportSnapshotItem }[];
  }[];
  /**
   * Direct source items of the cells' items, by id. Empty when the exporter declares `needs_source_bytes: false`
   * (then every item's `sources` is empty too).
   */
  readonly sources: Readonly<Record<string, ExportSnapshotItem>>;
}

export interface ExportProblem {
  readonly slot_index?: number;
  readonly cell_id?: string;
  readonly code: string;
  readonly message: string;
}

/**
 * A file an exporter returns. The name follows the file convention (`exportFileProblems`): unique, one segment, no
 * `/`, `\`, `..` or control characters, at most 128 characters, its extension agreeing with `media_type`; a ZIP's
 * entry paths follow it segment by segment (`zipEntryProblems`). The platform checks it before storing anything and
 * fails the Job with EXPORT_OUTPUT_INVALID otherwise.
 */
export interface ExportFile {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly media_type: string;
}

export type ExportOutput = { readonly files: readonly ExportFile[] } | { readonly problems: readonly ExportProblem[] };

/** A delivery format for published albums: collects every problem before refusing. */
export interface ExporterDeclaration {
  /** 建册用途。正式交付组只有主出口声明用途，其余成员只用于取包。 */
  readonly album_kind?: "LEVELS" | "GENERAL" | null;
  /** 声明正式交付组。规则变化须提升版本，同组格式在发布时一次性固化。 */
  readonly release?: { readonly version: string; readonly formats: readonly string[] };
  /** 声明后，建册、设置册位和发布均限定在这些产品。 */
  readonly products?: readonly string[];
  readonly format: string;
  /**
   * 曾用名（规则同产品的 `formerly`）：api 启动时把册上登记的旧导出器换成新名。发布记录与归档按格式名寻址、不可改写，
   * 旧名只要还被任一发布记录引用，改名就不生效并列入首页「待处理」（ADR-0043 §8）。
   */
  readonly formerly?: readonly string[];
  readonly title: string;
  readonly description: string;
  /** The curves it checks the album against (same checks as allocation: `matchesRow`, `meetsRow`). */
  readonly curves?: readonly CurveDeclaration[];
  /**
   * Whether the snapshot carries the direct source items with their bytes (default true). An exporter that reads only
   * the cells' items declares `false`: the sources are then not loaded at all (M12, ADR-0042 §9).
   */
  readonly needs_source_bytes?: boolean;
  export(snapshot: ExportSnapshot): ExportOutput;
}

export interface PlayerDeclaration {
  readonly id: string;
  readonly title: string;
  readonly products: readonly string[];
  readonly uses: readonly PlayerUse[];
  /** An html file relative to the player build root, e.g. `level.html`. */
  readonly entry: string;
}

/** A per-game system schedule (synced into the schedules table, read-only for users). */
export interface ScheduleDeclaration {
  readonly key: string;
  readonly name: string;
  /** Five-field cron, minute resolution. */
  readonly cron: string;
  readonly timezone?: string;
  readonly job: { readonly type: string; readonly params: Readonly<Record<string, unknown>> };
}

export const definePreset = (declaration: PresetDeclaration): PresetDeclaration => declaration;
export const definePreference = (declaration: PreferenceDeclaration): PreferenceDeclaration => declaration;
export const defineAllocator = (declaration: AllocatorDeclaration): AllocatorDeclaration => declaration;
export const defineExporter = (declaration: ExporterDeclaration): ExporterDeclaration => declaration;
export const definePlayer = (declaration: PlayerDeclaration): PlayerDeclaration => declaration;
export const defineSchedule = (declaration: ScheduleDeclaration): ScheduleDeclaration => declaration;
