// images 模块的游戏数据（ADR-0043 §8）：采购台账、证据、证据钉与设置；对象是自己行里记着的证据与原始响应。
import type { GameData, ObjectStorage } from "@erp4/platform";
import { purchaseGameData } from "@erp4/platform/connection";

export function imagesGameData(storage: Pick<ObjectStorage, "delete">): GameData {
  return purchaseGameData({ schema: "images", objectColumn: "image_key", after: [], storage });
}
