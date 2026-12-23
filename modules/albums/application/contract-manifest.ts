// 复制或调整册位都从同一结构计算清单摘要。具体选件由已发布修订锁定。
import { SLOT_MANIFEST_FORMAT, slotManifestDigest } from "@erp4/sdk";
import type { CellRecord, SlotRecord } from "./ports.ts";
export function contractManifest(
  gameId: string,
  pack: string,
  contract_digest: string | undefined,
  slots: readonly SlotRecord[],
  cells: readonly CellRecord[],
) {
  return contract_digest
    ? {
        pack,
        contract_digest,
        digest: slotManifestDigest({
          game_id: gameId,
          format: SLOT_MANIFEST_FORMAT,
          pack,
          contract_digest,
          slots: slots.map((s) => {
            const own = cells.filter((c) => c.slot_id === s.id);
            if (own.length !== 1 || !own[0]) throw Error("Invalid contract slot");
            return {
              name: s.name,
              product_id: own[0].product_id,
              spec: s.spec ?? {},
              target: s.target,
              part: s.part,
              variant: s.variant,
              ...(s.title === null ? {} : { title: s.title }),
              ...(s.brief === null ? {} : { brief: s.brief }),
            };
          }),
        }),
      }
    : undefined;
}
