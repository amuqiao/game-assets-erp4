// 关卡分配只遵循册位条件，来源画作去重。平台已计算每个册位的候选资格，游戏不复制条件编译器。
import { type AllocationCandidate, type AllocationInput, type AllocationOutput, defineAllocator } from "@erp4/sdk";

/** 在册位与画作来源构成的二分图上寻找增广路，避免先填宽松位置导致严格位置缺货。 */
export function allocateLevels(input: AllocationInput): AllocationOutput {
  const targets = input.slots.flatMap((slot) => {
    if (!slot.cells.some((c) => c.target)) return [];
    if (slot.candidate_ids === undefined) throw Error(`Missing qualified candidates for slot ${slot.slot_id}`);
    const allowed = new Set(slot.candidate_ids);
    const bestBySource = new Map<string, AllocationCandidate>();
    for (const item of [...input.candidates].sort(
      (a, b) =>
        Number(b.recommended) - Number(a.recommended) ||
        b.created_at.localeCompare(a.created_at) ||
        b.item_id.localeCompare(a.item_id),
    )) {
      if (item.product !== "level" || item.attributes.usage !== "production" || !allowed.has(item.item_id)) continue;
      if (item.source_item_id === undefined) throw Error(`Missing artwork source for level ${item.item_id}`);
      if (!bestBySource.has(item.source_item_id)) bestBySource.set(item.source_item_id, item);
    }
    return slot.cells.filter((c) => c.target).map((cell) => ({ cell, candidates: [...bestBySource.values()] }));
  });
  const sourceOwner = new Map<string, number>();
  const chosen = new Map<number, AllocationCandidate>();
  const augment = (index: number, visited: Set<string>): boolean => {
    const available = targets[index]?.candidates ?? [];
    const free = available.find(
      (item) => !visited.has(item.source_item_id as string) && !sourceOwner.has(item.source_item_id as string),
    );
    if (free !== undefined) {
      sourceOwner.set(free.source_item_id as string, index);
      chosen.set(index, free);
      return true;
    }
    for (const item of available) {
      const source = item.source_item_id as string;
      if (visited.has(source)) continue;
      visited.add(source);
      const owner = sourceOwner.get(source);
      if (owner !== undefined && !augment(owner, visited)) continue;
      sourceOwner.set(source, index);
      chosen.set(index, item);
      return true;
    }
    return false;
  };
  for (let index = 0; index < targets.length; index++) augment(index, new Set());
  return {
    assignments: targets.map(({ cell, candidates }, index) => ({
      cell_id: cell.cell_id,
      item_id: chosen.get(index)?.item_id ?? null,
      empty_reason: chosen.has(index)
        ? null
        : {
            code: candidates.length === 0 ? "LEVEL_CONDITIONS_UNMET" : "LEVEL_ARTWORK_EXHAUSTED",
            message:
              candidates.length === 0
                ? "没有符合本册位条件且未被已选关卡占用画作的正式制作关卡；请检查尺寸、步数、模型版本、机制或补充库存"
                : "符合条件的关卡画作来源已被其他位置使用；需要更多不同画作的关卡，或调整册位条件",
          },
    })),
  };
}

export const levelAllocator = defineAllocator({
  id: "level_requirements",
  title: "按关卡要求分配",
  description: "只选符合册位条件的关卡，整册画作来源不重复；保护已选位置，缺货给出原因，先预览再应用",
  products: ["level"],
  default: true,
  distinct_source: {
    product: "level",
    role: "artwork",
    latest_by_content: ["difficulty_model", "difficulty_model_version"],
  },
  allocate: allocateLevels,
});
