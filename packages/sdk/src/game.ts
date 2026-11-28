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
}

export function defineGame(declaration: GameDeclaration): GameDeclaration {
  return declaration;
}
