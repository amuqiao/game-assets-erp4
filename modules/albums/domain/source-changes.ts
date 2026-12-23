import type { CellChange } from "./cell-changes.ts";

interface Binding {
  readonly item_id: string;
  readonly role: string;
  readonly position: number | null;
  readonly source_item_id: string;
}

/** 同一角色按序号逐项对照，保留未变的来源，以便确认哪些旧图会被复用。 */
export function sourceChanges(changes: readonly CellChange[], bindings: readonly Binding[]) {
  const byItem = new Map<string, Map<string, Binding>>();
  for (const binding of bindings) {
    const roles = byItem.get(binding.item_id) ?? new Map<string, Binding>();
    roles.set(JSON.stringify([binding.role, binding.position]), binding);
    byItem.set(binding.item_id, roles);
  }
  return changes.flatMap(({ cell_id, expected_item_id, item_id }) => {
    const before = expected_item_id === null ? undefined : byItem.get(expected_item_id);
    const after = item_id === null ? undefined : byItem.get(item_id);
    const roles = new Map([...(before ?? []), ...(after ?? [])]);
    return [...roles].map(([key, { role, position }]) => ({
      cell_id,
      role,
      position,
      before_item_id: before?.get(key)?.source_item_id ?? null,
      after_item_id: after?.get(key)?.source_item_id ?? null,
    }));
  });
}
