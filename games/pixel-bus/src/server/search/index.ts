// 出关的线程池任务（B2-0010 §1，R35）：每个候选一个 build、入选候选一个 measure，各经 `ctx.compute` 跑一个任务。
// Job 类型（`level_build` / `level_measure`）的登记属出关编排（C 段）。

import { type ComputeTask, defineComputeTask } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import type { BuildInput, BuildOutput, MeasureInput, MeasureOutput } from "./tasks.ts";

export type { BuildInput, BuildOutput, MeasureInput, MeasureOutput } from "./tasks.ts";

const file = new URL("./tasks.ts", import.meta.url).href;

export const levelBuildTask: ComputeTask<BuildInput, BuildOutput> = defineComputeTask({
  id: `${JOB_NAMESPACE}.level_build`,
  file,
  export: "buildCandidate",
});

export const levelMeasureTask: ComputeTask<MeasureInput, MeasureOutput> = defineComputeTask({
  id: `${JOB_NAMESPACE}.level_measure`,
  file,
  export: "measureCandidate",
});
