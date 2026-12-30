// 册只选择成品，交付角色从固定来源展开。来源解释与原件来源追溯分离，平台不猜主题或文件名。
import { type AssetContract, canonicalJson, contractPositions, type ProductDeclaration } from "@erp4/sdk";
import type { AssetPackSelection, PackCell, PackProblem } from "@erp4/sdk/asset-pack";

export interface DeliverySource {
  readonly role: string;
  readonly position: number | null;
  readonly item_id: string;
}
export function expandDeliverySelections(
  contract: AssetContract,
  selected: readonly PackCell[],
  products: readonly ProductDeclaration[],
  sources: ReadonlyMap<string, readonly DeliverySource[]>,
  items: ReadonlyMap<string, PackCell["item"]>,
): { cells: PackCell[]; selections: AssetPackSelection[]; problems: PackProblem[] } {
  const cells: PackCell[] = [];
  const selections: AssetPackSelection[] = [];
  const problems: PackProblem[] = [];
  const positions = contractPositions(contract, products);
  for (const { slot: expected, outputs: bindings, optional } of positions) {
    const matches = selected.filter((c) => c.slot.name === expected.name);
    const picked = matches[0];
    if (!picked && optional) {
      selections.push({ position: expected.name, product_id: expected.product_id, item_id: null, outputs: [] });
      continue;
    }
    const fail = (message: string) =>
      problems.push({
        ...(picked ? { cell_id: picked.cell_id, slot_index: picked.slot_index } : {}),
        code: "CONTRACT_SELECTION_INVALID",
        message: `位置「${expected.name}」：${message}`,
      });
    if (
      !picked ||
      matches.length !== 1 ||
      picked.item.product !== expected.product_id ||
      picked.slot.target !== (expected.target ?? expected.name) ||
      picked.slot.part !== (expected.part ?? null) ||
      picked.slot.variant !== (expected.variant ?? 1) ||
      canonicalJson(picked.slot.spec) !== canonicalJson(expected.spec)
    ) {
      fail("成品缺失、重复或册位规格与合同不符");
      continue;
    }
    const outputs: AssetPackSelection["outputs"] = [];
    for (const { role, source, slot: specification } of bindings) {
      const key = specification.name;
      const links =
        source === undefined ? [] : (sources.get(picked.item.item_id) ?? []).filter((s) => s.role === source);
      const item =
        source === undefined
          ? picked.item
          : links.length === 1 && links[0]?.position === null
            ? items.get(links[0].item_id)
            : undefined;
      if (!item || specification.product_id !== item.product) {
        fail(`角色 ${role} 缺少同游戏、规格匹配的单个叶子原件`);
        continue;
      }
      const existing = cells.find((c) => c.slot.name === key);
      if (existing) {
        if (canonicalJson(existing.item) !== canonicalJson(item)) {
          fail(`共享输出 ${key} 必须引用同一个原件及参数`);
          continue;
        }
      } else {
        cells.push({
          ...picked,
          slot: {
            slot_id: picked.slot.slot_id,
            name: key,
            target: specification.target ?? key,
            part: specification.part ?? null,
            variant: specification.variant ?? 1,
            spec: specification.spec,
          },
          item,
        });
      }
      outputs.push({ role, key, item_id: item.item_id });
    }
    selections.push({
      position: expected.name,
      product_id: expected.product_id,
      item_id: picked.item.item_id,
      outputs,
    });
  }
  const required = new Set(positions.map((p) => p.slot.name));
  for (const extra of selected) {
    if (required.has(extra.slot.name)) continue;
    const reason = extraSlotIssue(contract, products, extra.slot.name, extra.item.product);
    if (reason)
      problems.push({
        code: "CONTRACT_SELECTION_INVALID",
        cell_id: extra.cell_id,
        slot_index: extra.slot_index,
        message: reason,
      });
    else cells.push({ ...extra, slot: { ...extra.slot, reserve: true } });
  }
  const selectedIds = selections.flatMap((s) => (s.item_id === null ? [] : [s.item_id]));
  if (new Set(selectedIds).size !== selectedIds.length)
    problems.push({
      code: "CONTRACT_SELECTION_INVALID",
      message: "独立位置不能重复选择同一成品，复用须通过输出角色声明",
    });
  return { cells, selections, problems };
}

/** 储备件不增加合同选件。没有角色绑定的组合件无法展开。 */
export function extraSlotIssue(
  contract: AssetContract,
  products: readonly ProductDeclaration[],
  name: string,
  id: string,
) {
  if (contract.definition.slots.some((s) => s.name === name)) return `储备位置「${name}」与合同输出键重复`;
  const product = products.find((p) => p.id === id);
  if (!product?.delivery || product.delivery_roles) return `储备位置「${name}」只能使用可直接交付的产品`;
  return null;
}
