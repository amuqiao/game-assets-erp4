// defineGame (ADR-0027 §2): a game is one value of declarations; the host lists games explicitly and validates them
// all at assembly, reporting every problem at once.

import type { z } from "zod";
import { type AssetContract, contractAlbumSlots } from "./asset-contract.ts";
import type { GameErrorDeclaration } from "./errors.ts";
import type { JobDeclaration } from "./jobs.ts";
import type {
  AllocatorDeclaration,
  ExporterDeclaration,
  PlayerDeclaration,
  PreferenceDeclaration,
  PresetDeclaration,
  ScheduleDeclaration,
} from "./operators.ts";
import type { ProductDeclaration } from "./products.ts";
import type { AnyRegistry } from "./registry.ts";
import type { AnyToolDeclaration } from "./tools.ts";
import type { UpgradeDeclaration } from "./upgrade.ts";

export type AnyJobDeclaration = JobDeclaration<z.ZodObject, z.ZodType>;

/** 本机工作台页面（ADR-0027 §2「本机工作台与种子」）：`id` 是页面文件名（`<id>.html`），小写字母、数字、短横线、下划线，首字符为字母或数字。 */
export interface StudioPageDeclaration {
  readonly id: string;
  readonly title: string;
}

/** 本机工作台：构建脚本在 `games/<游戏>/studios/<id>/build.mjs`，输出到 `apps/web/studios/<游戏 id>/<id>/`；`pnpm studios:build` 按声明构建。 */
export interface StudioDeclaration {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly pages: readonly StudioPageDeclaration[];
}

export interface GameDeclaration {
  /** kebab-case (`space-cats`). */
  readonly id: string;
  readonly title: string;
  readonly asset_contracts?: readonly AssetContract[];
  readonly products: readonly ProductDeclaration[];
  readonly jobs: readonly AnyJobDeclaration[];
  readonly presets?: readonly PresetDeclaration[];
  readonly preferences?: readonly PreferenceDeclaration[];
  readonly allocators?: readonly AllocatorDeclaration[];
  readonly exporters?: readonly ExporterDeclaration[];
  readonly players?: readonly PlayerDeclaration[];
  readonly errors?: readonly GameErrorDeclaration[];
  readonly schedules?: readonly ScheduleDeclaration[];
  /** 工具（ADR-0027 §8）：按声明顺序对外；一个工具一个文件，`src/server/tools/index.ts` 导出 `TOOLS`。 */
  readonly tools?: readonly AnyToolDeclaration[];
  /** 登记表（ADR-0027 §9）：游戏的工艺与尺子，每张表由 `defineRegistry` 造；平台只校验、列出。 */
  readonly registries?: readonly AnyRegistry[];
  /** 本机工作台（只在开发机构建，不进发布包）；装配校验 id 格式与唯一性。 */
  readonly studios?: readonly StudioDeclaration[];
  /** 数据升级（ADR-0043 §8）：按声明顺序串行执行，每个成功一次后记台账；`run` 只能经 `ctx` 的模块合同读写。 */
  readonly upgrades?: readonly UpgradeDeclaration[];
}

/** The error code prefix (`gameErrorPrefix`) and the Job namespace (`jobNamespace`) are derived from `id`, never declared. */
export function defineGame(declaration: GameDeclaration): GameDeclaration {
  const keys = new Set<string>();
  for (const { definition: d } of declaration.asset_contracts ?? []) {
    const key = d.id + "@" + d.version;
    if (
      d.game_id !== declaration.id ||
      keys.has(key) ||
      d.slots.some((s) => !declaration.products.some((p) => p.id === s.product_id && p.delivery && p.slot_spec)) ||
      contractAlbumSlots({ definition: d }).some(
        (s) =>
          !declaration.products.some((p) => p.id === s.product_id && (p.delivery || p.delivery_roles) && p.slot_spec),
      )
    )
      throw Error("Invalid asset contract: " + key);
    keys.add(key);
  }
  return declaration;
}
