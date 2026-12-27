// 测试辅助：经 `runJob` 跑游戏的叶子 Job（与引擎同形：参数解析两次、检查点纯 JSON 等，ADR-0027 §7）。
import type { Evidence } from "@erp4/sdk";
import { type RunJobOptions, runProduction } from "@erp4/sdk/testing";
import { pixelBusGame } from "../../../module.ts";

type Job = (typeof pixelBusGame.jobs)[number];

export function evidence(id: string, content: Uint8Array): Evidence {
  return { id, media_type: "image/png", content };
}

/** 参数里的件引用（角色名 = 参数名）由给定的输入件补上，调用方不用写两遍。 */
function withRefs(rawParams: unknown, inputs: RunJobOptions["inputs"]): unknown {
  const refs = Object.fromEntries(Object.entries(inputs ?? {}).map(([role, items]) => [role, items[0]?.item_id]));
  return { ...refs, ...(rawParams as Record<string, unknown>) };
}

export async function runLeaf(job: Job, rawParams: unknown, options: RunJobOptions = {}) {
  if (job.kind !== "PRODUCTION" || job.execution !== "LEAF") throw new Error(`${job.type} is not a leaf production`);
  return (await runProduction(pixelBusGame, job.type, withRefs(rawParams, options.inputs), options)).output;
}
