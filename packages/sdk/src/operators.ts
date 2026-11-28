// The other game declarations (ADR-0025 §4–§5, ADR-0026, ADR-0029, ADR-0017): presets, preferences, allocators,
// exporters, players and system schedules. Functions are pure and deterministic (ADR-0028).
import type { AttributeValues } from "./attributes.ts";
import type { PlayerUse } from "./enums.ts";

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

export interface AllocationInput {
  readonly slots: readonly {
    readonly slot_id: string;
    readonly cells: readonly { readonly cell_id: string; readonly product: string; readonly item_id: string | null }[];
  }[];
  readonly candidates: readonly AllocationCandidate[];
}

export interface AllocationOutput {
  readonly assignments: readonly {
    readonly cell_id: string;
    readonly item_id: string | null;
    readonly empty_reason: { readonly code: string; readonly message: string } | null;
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
  allocate(input: AllocationInput): AllocationOutput;
}

export interface ExportSnapshotItem {
  readonly item_id: string;
  readonly product: string;
  readonly attributes: AttributeValues;
  readonly grade: string;
  readonly content: Uint8Array;
  readonly media_type: string;
  readonly sha256: string;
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

export type ExportOutput =
  | { readonly files: readonly { readonly name: string; readonly bytes: Uint8Array; readonly media_type: string }[] }
  | { readonly problems: readonly ExportProblem[] };

/** A delivery format for published albums: collects every problem before refusing. */
export interface ExporterDeclaration {
  readonly format: string;
  readonly title: string;
  readonly description: string;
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
