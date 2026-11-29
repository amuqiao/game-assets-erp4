// 出关的线程池任务（B2-0006 §6）：search 与 measure 子 Job 各经 `ctx.compute` 跑一个任务。
import { type ComputeTask, defineComputeTask } from "@erp4/sdk";
import type { MeasureInput, MeasureOutput, SearchInput, SearchOutput } from "./tasks.ts";

export { columnChoices, NODE_BUDGET, ROLLOUTS, type SeedOutcome, type SeedSearch, searchSeed } from "./climb.ts";
export type { MeasureInput, MeasureOutput, SearchInput, SearchOutput } from "./tasks.ts";

const file = new URL("./tasks.ts", import.meta.url).href;

export const levelSearchTask: ComputeTask<SearchInput, SearchOutput> = defineComputeTask({
  id: "bead_bus2.level_search",
  file,
  export: "searchSeeds",
});

export const levelMeasureTask: ComputeTask<MeasureInput, MeasureOutput> = defineComputeTask({
  id: "bead_bus2.level_measure",
  file,
  export: "measureLevel",
});
