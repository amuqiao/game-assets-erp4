// The other game declarations (ADR-0025 §4–§5, ADR-0026, ADR-0029, ADR-0017): presets, preferences, allocators,
// exporters, players and system schedules. Functions are pure and deterministic (ADR-0028).
import type { AttributeValues } from "./attributes.ts";
import type { CurveDeclaration } from "./curves.ts";
import type { AllocationMode, PlayerUse } from "./enums.ts";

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
 * `EMPTY_ONLY` and included under `ALL`.
 */
export interface AllocationInput {
  readonly mode: AllocationMode;
  readonly slots: readonly { readonly slot_id: string; readonly cells: readonly AllocationCell[] }[];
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
  /** Its direct sources, in role then position order; each is in the snapshot's `sources`. */
  readonly sources: readonly ExportSnapshotSource[];
}

export interface ExportSnapshot {
  readonly album: {
    readonly id: string;
    readonly name: string;
    readonly revision: number;
    readonly published_at: string;
  };
  readonly slots: readonly {
    readonly slot_id: string;
    readonly name: string;
    readonly cells: readonly { readonly cell_id: string; readonly item: ExportSnapshotItem }[];
  }[];
  /** Direct source items of the cells' items, by id. */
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
  readonly format: string;
  readonly title: string;
  readonly description: string;
  /** The curves it checks the album against (same checks as allocation: `matchesRow`, `meetsRow`). */
  readonly curves?: readonly CurveDeclaration[];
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
