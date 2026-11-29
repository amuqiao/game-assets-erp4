// 测试辅助：在 SDK 的假上下文里跑游戏的叶子与编排 Job（参数先按声明解析；编排步骤的结果像检查点一样经过 JSON）。
import type { AttributeValues, ChildOutcome, Evidence, GameContext, InputItem, ProductionOutput, z } from "@erp4/sdk";
import {
  createFakeContext,
  createFakeOrchestrationContext,
  type FakeContextOptions,
  type FakeOrchestrationOptions,
} from "@erp4/sdk/testing";
import type { beadBus2Game } from "../../../module.ts";

type Job = (typeof beadBus2Game.jobs)[number];

export function evidence(id: string, content: Uint8Array): Evidence {
  return { id, media_type: "image/png", content };
}

export const succeeded = (key: string): ChildOutcome => ({
  state: "SUCCEEDED",
  job_id: `job-${key}`,
  result: { evidence_id: `ev-${key}` },
});

export const failed = (code: string): ChildOutcome => ({ state: "FAILED", job_id: "job-x", code });

export function themeInput(fields: AttributeValues = { title: "雪人", subject_en: "a snowman" }): InputItem {
  return {
    item_id: "theme-item",
    product: "theme",
    attributes: fields,
    content: new TextEncoder().encode(JSON.stringify(fields)),
    media_type: "application/json",
  };
}

function withRefs(rawParams: unknown, inputs: FakeContextOptions<unknown>["inputs"]): unknown {
  const refs = Object.fromEntries(Object.entries(inputs ?? {}).map(([role, items]) => [role, items[0]?.item_id]));
  return { ...refs, ...(rawParams as Record<string, unknown>) };
}

export async function runLeaf(
  job: Job,
  rawParams: unknown,
  options: Omit<FakeContextOptions<unknown>, "params"> = {},
): Promise<ProductionOutput> {
  if (job.kind !== "PRODUCTION" || job.execution !== "LEAF") throw new Error(`${job.type} is not a leaf production`);
  const params = job.params.parse(withRefs(rawParams, options.inputs)) as z.output<typeof job.params>;
  return job.execute(createFakeContext({ ...options, params }) as GameContext<typeof params>, params);
}

export async function runOrchestrated(
  job: Job,
  rawParams: unknown,
  options: Omit<FakeOrchestrationOptions<unknown>, "params"> = {},
) {
  if (job.kind !== "PRODUCTION" || job.execution !== "ORCHESTRATED") throw new Error(`${job.type} is not orchestrated`);
  const params = job.params.parse(withRefs(rawParams, options.inputs)) as z.output<typeof job.params>;
  const ctx = createFakeOrchestrationContext({ ...options, params });
  const step = ctx.step.bind(ctx);
  ctx.step = async (name, work) => step(name, async () => JSON.parse(JSON.stringify(await work())));
  const output = await job.run(ctx, params);
  return { output, steps: ctx.steps, submitted: ctx.submitted };
}
