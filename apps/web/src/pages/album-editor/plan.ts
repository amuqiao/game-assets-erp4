// The plan preview's model (ADR-0026 §3): what each entry of an allocation result does to its cell — replace the item
// it held, fill an empty cell, or leave it empty (with the API's reason) — read from the entry alone: `item_id` is the
// cell's value after applying, `from_item_id` what it held when the plan was computed. An entry with both null only
// carries its reason (nothing changes on applying). Pure functions over data already read.
import {
  type AllocationResult,
  type Assignment,
  type AssignmentKind,
  assignmentKind,
} from "../../api/queries/albums.ts";
import { ASSIGNMENT_KIND } from "../../dicts/index.ts";

export type GhostKind = AssignmentKind;

export const GHOST_TITLE: Readonly<Record<GhostKind, string>> = {
  replace: ASSIGNMENT_KIND.replace.title,
  fill: ASSIGNMENT_KIND.fill.title,
  empty: ASSIGNMENT_KIND.empty.title,
};

export const ghostKind = assignmentKind;

/** The plan's entries by cell. */
export const entriesByCell = (result: AllocationResult): ReadonlyMap<string, Assignment> =>
  new Map(result.assignments.map((entry) => [entry.cell_id, entry]));

/** The items the plan puts in, to be read by id (`items:search { id[] }`, in batches). */
export const plannedItemIds = (result: AllocationResult): string[] =>
  result.assignments.flatMap((entry) => (entry.item_id === null ? [] : [entry.item_id]));

/** What the entry says in words (a tile's label): 「新填 card-3」「替换为 card-3」「留空：缺 3 星卡」. */
export function ghostLabel(entry: Assignment, title: string | undefined): string {
  const kind = ghostKind(entry);
  if (kind === "empty") return entry.empty_reason ? `留空：${entry.empty_reason.message}` : "留空";
  const name = title ?? "（件读取中）";
  return kind === "fill" ? `新填 ${name}` : `替换为 ${name}`;
}
