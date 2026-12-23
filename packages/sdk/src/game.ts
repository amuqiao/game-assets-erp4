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

export type AnyJobDeclaration = JobDeclaration<z.ZodObject, z.ZodType>;

export interface GameDeclaration {
  /** kebab-case (`bead-bus`). */
  readonly id: string;
  readonly title: string;
  /** The id upper-cased with `-` → `_` (`BEAD_BUS`); every game error code starts with `<errorPrefix>_`. */
  readonly errorPrefix: string;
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
}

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
