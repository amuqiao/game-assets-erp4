import type { ObjectRef, References, Tx } from "@erp4/platform";
import type { ItemStore } from "./ports.ts";

// 离线烘焙可以在原图入库后补登。登记不改原图的生产来源，但原图入册后同样需要保留模型。
export async function referenceHolders(
  tx: Tx,
  deps: { readonly items: ItemStore; readonly references: References },
  ids: readonly string[],
) {
  const originals = await deps.items.bakedOriginals(tx, ids);
  const models = new Map<string, string[]>();
  for (const { item_id, model_id } of originals) {
    const list = models.get(item_id) ?? [];
    list.push(model_id);
    models.set(item_id, list);
  }
  const asked = new Set(ids);
  const found = await deps.references.holders(tx, "ITEM", [...new Set([...ids, ...models.keys()])]);
  const held: { id: string; holder: ObjectRef }[] = [];
  for (const { id, holder } of found) {
    if (asked.has(id)) held.push({ id, holder });
    if (holder.kind === "ALBUM") for (const model of models.get(id) ?? []) held.push({ id: model, holder });
  }
  return held;
}
