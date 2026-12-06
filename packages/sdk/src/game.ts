// defineGame (ADR-0027 §2): a game is one value of declarations; the host lists games explicitly and validates them
// all at assembly, reporting every problem at once.
import type { z } from "zod";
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
  /** 登记表（ADR-0027 §9）：游戏的可替换实现，每张表由 `defineRegistry` / `defineStrategyRegistry` 造；平台只校验、列出。 */
  readonly registries?: readonly AnyRegistry[];
}

export function defineGame(declaration: GameDeclaration): GameDeclaration {
  return declaration;
}
