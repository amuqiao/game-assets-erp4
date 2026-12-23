// 册只选择成品，交付角色从固定来源展开。来源解释与原件来源追溯分离，平台不猜主题或文件名。
import { type AssetContract, canonicalJson, contractAlbumSlots, type ProductDeclaration } from "@erp4/sdk";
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
  const expectedSlots = contractAlbumSlots(contract);
  for (const [i, selection] of contract.definition.selections.entries()) {
    const matches = selected.filter((c) => c.slot.name === selection.position);
    const picked = matches[0];
    const fail = (message: string) =>
      problems.push({
        ...(picked ? { cell_id: picked.cell_id, slot_index: picked.slot_index } : {}),
        code: "CONTRACT_SELECTION_INVALID",
        message: `位置「${selection.position}」：${message}`,
      });
    const expected = expectedSlots[i];
    if (
      !picked ||
      matches.length !== 1 ||
      picked.item.product !== selection.product_id ||
      !expected ||
      picked.slot.target !== (expected.target ?? expected.name) ||
      picked.slot.part !== (expected.part ?? null) ||
      picked.slot.variant !== (expected.variant ?? 1) ||
      canonicalJson(picked.slot.spec) !== canonicalJson(expected.spec)
    ) {
      fail("成品缺失、重复或册位规格与合同不符");
      continue;
    }
    const product = products.find((p) => p.id === selection.product_id);
    const roles = product?.delivery_roles;
    const outputs: AssetPackSelection["outputs"] = [];
    if (
      roles &&
      (roles.length !== Object.keys(selection.outputs).length || roles.some((r) => !(r.role in selection.outputs)))
    ) {
      fail("产品角色与合同不一致");
      continue;
    }
    for (const [role, key] of Object.entries(selection.outputs)) {
      const specification = contract.definition.slots.find((s) => s.name === key);
      const declaredRole = roles?.find((r) => r.role === role);
      const links = declaredRole
        ? (sources.get(picked.item.item_id) ?? []).filter((s) => s.role === declaredRole.source)
        : [];
      const source = declaredRole ? product?.sources?.find((s) => s.role === declaredRole.source) : undefined;
      const item = roles
        ? links.length === 1 && links[0]?.position === null
          ? items.get(links[0].item_id)
          : undefined
        : picked.item;
      const leafProduct = products.find((p) => p.id === item?.product);
      if (
        !specification ||
        !item ||
        !leafProduct?.delivery ||
        leafProduct.delivery_roles ||
        (roles ? !source || source.many || source.product !== item.product : role !== "main") ||
        specification.product_id !== item.product
      ) {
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
      position: selection.position,
      product_id: selection.product_id,
      item_id: picked.item.item_id,
      outputs,
    });
  }
  const selectedIds = selections.map((s) => s.item_id);
  if (new Set(selectedIds).size !== selectedIds.length)
    problems.push({
      code: "CONTRACT_SELECTION_INVALID",
      message: "独立位置不能重复选择同一成品，复用须通过输出角色声明",
    });
  return { cells, selections, problems };
}
