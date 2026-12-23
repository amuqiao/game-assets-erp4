// 工具「合计分数」（ADR-0027 §8）：把算法函数 `tally` 包成工具，给 CLI 与 agent 直接调用。只是一层声明：
// Job `example.notes_tally` 直接调 `tally`，不调本工具。新游戏照这个写法把自己的尺子、读数、校验做成工具，或删掉本文件与
// `index.ts` 里的一行。入参写全前置条件并设上限（工具在 api 进程里同步执行、没有超时）：最多 50 个、每个 0–1000，
// 与 Job 参数同口径。
import { defineTool, z } from "@erp4/sdk";
import { tally } from "../index.ts";

export const tallyTool = defineTool({
  name: "tally",
  title: "合计分数",
  description:
    "把一组分数（1–50 个，每个 0–1000 的整数）加起来。total 是合计；summary 是给人看的一句话（个数与合计）。",
  input: z.strictObject({
    scores: z.array(z.int().min(0).max(1000)).min(1).max(50).meta({ description: "要合计的分数" }),
  }),
  output: z.strictObject({ total: z.int(), summary: z.string() }),
  run: ({ scores }) => tally(scores),
  examples: [{ scores: [3, 4, 5] }],
});
