// A batch's selection (ADR-0015 §7): from each succeeded entry's production result, every item (`ALL`) or the items that
// met the frozen target grade (`MATCHED`, `matched === true`), in plan order then rank. Pure.

export interface EntryItems {
  readonly index: number;
  readonly items: readonly { readonly item_id: string; readonly rank: number; readonly matched: boolean | null }[];
}

export function select(entries: readonly EntryItems[], how: "ALL" | "MATCHED"): string[] {
  return [...entries]
    .sort((a, b) => a.index - b.index)
    .flatMap((entry) =>
      [...entry.items]
        .sort((a, b) => a.rank - b.rank)
        .filter((item) => how === "ALL" || item.matched === true)
        .map((item) => item.item_id),
    );
}

/** The selected items still alive go to the outputs; the others are reported as unavailable (selection order kept). */
export function splitAvailable(
  selected: readonly string[],
  alive: ReadonlySet<string>,
): { readonly available: string[]; readonly unavailable: string[] } {
  return {
    available: selected.filter((id) => alive.has(id)),
    unavailable: selected.filter((id) => !alive.has(id)),
  };
}
