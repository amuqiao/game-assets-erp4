// 下线残留检查的实现：带 `game_id` 的表由平台按 information_schema 扫描，对象前缀问对象存储。
import type { ObjectStorage } from "@erp4/platform";
import { residualGameRows } from "@erp4/platform/connection";
import type { ResidueScan } from "../application/game-ports.ts";

export function residueScan(storage: Pick<ObjectStorage, "list" | "delete">): ResidueScan {
  return {
    rows: (tx, gameId) => residualGameRows(tx, gameId),
    objects: async (prefix) => (await storage.list(prefix)).map((o) => o.key),
    async sweep(prefix) {
      const keys = (await storage.list(prefix)).map((o) => o.key);
      for (const key of keys) await storage.delete(key);
      return keys.length;
    },
  };
}
