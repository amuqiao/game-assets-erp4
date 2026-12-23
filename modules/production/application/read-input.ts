// Reading an input item for game code (ADR-0027 §4, ADR-0018): the item's attributes and content reference in a short
// read transaction, then the bytes outside it, checked against the digest. An item or content that is gone is a
// failure the Job cannot recover from by itself (`JOB_INPUT_MISSING`, not retryable).
import { AppError, sha256Hex } from "@erp4/platform";
import type { InputItem } from "@erp4/sdk";
import type { ProductionDeps } from "./ports.ts";

export async function readInputItem(deps: ProductionDeps, gameId: string, itemId: string): Promise<InputItem> {
  const { fact, sources } = await deps.database.transaction(async (tx) => {
    const [fact] = await deps.items.facts(tx, gameId, [itemId]);
    const sources = await deps.items.directSources(tx, gameId, [itemId]);
    return { fact, sources };
  });
  if (fact === undefined) throw new AppError("JOB_INPUT_MISSING", { detail: `件 ${itemId} 已不存在` });
  const bytes = await deps.items.readBlob(fact.content);
  if (bytes === null) throw new AppError("JOB_INPUT_MISSING", { detail: `件 ${itemId} 的原件已不在` });
  if (sha256Hex(bytes) !== fact.content.sha256)
    throw new AppError("JOB_INPUT_MISSING", { detail: `件 ${itemId} 的原件与登记的摘要不符` });
  return {
    item_id: fact.id,
    sources: sources.map(({ role, source_item_id }) => ({ role, item_id: source_item_id })),
    product: fact.product_id,
    attributes: fact.attributes as InputItem["attributes"],
    content: bytes,
    media_type: fact.content.media_type,
    sha256: fact.content.sha256,
  };
}
