// 加工工艺的合同（B2-0005 §4.3，ADR-0027 §9）：工艺 = 自己写逻辑的完整加工做法，输入合并后的网格、尺寸、链路种子与回环
// 设置，交付停止原因、起点损失、最后保留的状态与回环记录。合同的约束核对交付本身（每个状态不改尺寸与空格、颜色数不超
// 上限，保留数不超回环设置）；每一步工序的约束由 `fixedSteps` / `beamLoop` 核对。`chainCraft` 写「固定段 + 回环」这一类
// 工艺，`meta.variable` 由固定段里有没有随机工序推出（能推出的不手写）。
import { registryContract, z } from "@erp4/sdk";
import { EMPTY_CELL } from "../../../shared/palette.ts";
import type { Grid } from "../image.ts";
import { type ArtSize, artSizeByKey } from "../sizes.ts";
import { beamLoop, type ChainContext, type ChainInput, fixedSteps, type LoopRound, makeJudge } from "./chain.ts";
import { gridProblems, type Step } from "./step.ts";

export const PROCESS_CRAFT_KIND = "process_craft";

const GRID = z.strictObject({ width: z.int().min(1), height: z.int().min(1), rows: z.array(z.string()).readonly() });
const STEP = z.strictObject({
  key: z.string(),
  version: z.int().min(1),
  changed: z.int().min(0),
  note: z.string(),
  source: z.enum(["PLAN", "LOOP"]),
  seed: z.string().nullable(),
  loss: z.number().nullable(),
});

/** 合同示例：17×18 一张带断线、大块与空格的图；回环 1 步、入围与保留各 1 个（合同测试要快）。 */
function exampleGrid(size: ArtSize): Grid {
  const rows: string[] = [];
  for (let y = 0; y < size.height; y++) {
    let row = "";
    for (let x = 0; x < size.width; x++) {
      if (size.composition === "SUBJECT" && (x < 2 || y < 2)) row += EMPTY_CELL;
      else if (y === 9 && x !== 8) row += "j";
      else row += x < 9 ? "a" : y < 9 ? "b" : "c";
    }
    rows.push(row);
  }
  return { width: size.width, height: size.height, rows };
}
const EXAMPLE_SIZE = artSizeByKey("s17x18");
const EXAMPLE_GRID = exampleGrid(EXAMPLE_SIZE);

export const ProcessCraftContract = registryContract({
  kind: PROCESS_CRAFT_KIND,
  meta: z.strictObject({ variable: z.boolean() }),
  input: z.object({
    grid: GRID,
    size: z.custom<ArtSize>(),
    seed: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
    loop: z.strictObject({ steps: z.int().min(0), candidates: z.int().min(1), keep: z.int().min(1) }),
  }),
  output: z.strictObject({
    stop: z.enum(["HIT", "NO_GAIN", "MAX_STEPS", "OFF", "NOT_ADMITTED"]),
    start_loss: z.number(),
    states: z
      .array(z.strictObject({ grid: GRID, steps: z.array(STEP).readonly() }))
      .min(1)
      .readonly(),
    rounds: z.array(z.custom<LoopRound>()).readonly(),
  }),
  invariants: (input, output) => [
    ...(output.states.length > input.loop.keep
      ? [`${output.states.length} states exceed keep ${input.loop.keep}`]
      : []),
    ...output.states.flatMap((state, r) => gridProblems(input, state).map((p) => `state ${r + 1}: ${p}`)),
  ],
  context: (): ChainContext => ({ judge: makeJudge(EXAMPLE_GRID, EXAMPLE_SIZE, 1, () => 1) }),
  examples: [{ grid: EXAMPLE_GRID, size: EXAMPLE_SIZE, seed: "1", loop: { steps: 1, candidates: 1, keep: 1 } }],
});

/** 「固定段 + 回环」一类的工艺：固定段按顺序跑 `fixed`，回环按顺序试 `loop`（顺序进种子与平局）。 */
export function chainCraft(
  info: { readonly key: string; readonly version: number; readonly title: string },
  fixed: readonly Step[],
  loop: readonly Step[],
) {
  const identity = `${PROCESS_CRAFT_KIND}/${info.key}@${info.version}`;
  return ProcessCraftContract.define(
    { ...info, meta: { variable: fixed.some((step) => step.variable) } },
    (input: ChainInput, ctx: ChainContext) =>
      beamLoop(identity, loop, fixedSteps(identity, fixed, input, ctx), input, ctx),
  );
}
