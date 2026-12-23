// albums 的数据升级合同（ADR-0043 §8，ADR-0041 §4）：游戏的升级步骤只能经它读已发布册位的规格。只读，在本模块自己的
// 事务里执行；类型由 SDK 给出，游戏只依赖 SDK。
import type { Database, Tx, UpgradeContract } from "@erp4/platform";
import type { AlbumsUpgrade, PublishedSlotSpec } from "@erp4/sdk";

export interface UpgradeStore {
  /** 本游戏已发布册里带规格、放了件的格，按册、册位序、格序。 */
  publishedSlotSpecs(tx: Tx, gameId: string): Promise<PublishedSlotSpec[]>;
}

export function albumsUpgradeContract(deps: {
  readonly database: Pick<Database, "transaction">;
  readonly store: UpgradeStore;
}): UpgradeContract {
  return {
    name: "albums",
    create: (gameId): AlbumsUpgrade => ({
      publishedSlotSpecs: () => deps.database.transaction((tx) => deps.store.publishedSlotSpecs(tx, gameId)),
    }),
  };
}
