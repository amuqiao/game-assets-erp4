// items 的数据升级合同（ADR-0043 §8，ADR-0041 §4）：游戏的升级步骤只能经它读、改本游戏渲染记录的出图配方。每个调用在
// 本模块自己的事务里执行，写操作记一条审计（动作 `GAME_UPGRADE`，来源 `STARTUP`）。类型由 SDK 给出。
import { AppError, type Audit, type Database, type Tx, type UpgradeContract, withContext } from "@erp4/platform";
import type { ItemsUpgrade, RenderRecipe } from "@erp4/sdk";

export interface UpgradeStore {
  /** 本游戏的渲染记录配方；不属于本游戏的 id 不返回。 */
  recipes(tx: Tx, gameId: string, renderIds: readonly string[]): Promise<(RenderRecipe & { name: string })[]>;
  /** 锁住这条渲染记录并把 `fields` 并入配方；不属于本游戏返回 null，否则返回改前的配方。 */
  merge(
    tx: Tx,
    gameId: string,
    renderId: string,
    fields: Readonly<Record<string, unknown>>,
  ): Promise<{ model_id: string; name: string; before: Readonly<Record<string, unknown>> } | null>;
}

export function itemsUpgradeContract(deps: {
  readonly database: Pick<Database, "transaction">;
  readonly store: UpgradeStore;
  readonly audit: Audit;
}): UpgradeContract {
  return {
    name: "items",
    create: (gameId): ItemsUpgrade => ({
      renderRecipes: (renderIds) =>
        deps.database.transaction(async (tx) =>
          (await deps.store.recipes(tx, gameId, renderIds)).map(({ name: _name, ...recipe }) => recipe),
        ),
      mergeRecipe: (renderId, fields) =>
        deps.database.transaction((tx) =>
          withContext({ source: "STARTUP", game_id: gameId }, async () => {
            const merged = await deps.store.merge(tx, gameId, renderId, fields);
            if (merged === null) throw new AppError("NOT_FOUND", { detail: `渲染记录 ${renderId}` });
            const keys = Object.keys(fields).sort();
            await deps.audit.record(tx, {
              object: { kind: "ITEM", id: merged.model_id, name: merged.name },
              action: "GAME_UPGRADE",
              before: { render_id: renderId, recipe: pick(merged.before, keys) },
              after: { render_id: renderId, recipe: fields },
            });
          }),
        ),
    }),
  };
}

const pick = (source: Readonly<Record<string, unknown>>, keys: readonly string[]) =>
  Object.fromEntries(keys.filter((k) => Object.hasOwn(source, k)).map((k) => [k, source[k]]));
