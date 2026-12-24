// Test helpers: input fixtures, running a production against the SDK's fake contexts, and narrowing of the job
// declaration union. Source-role parameters are filled from the given inputs (the platform binds the two together).
import type { AttributeValues, GameContext, ProductionOutput, z } from "@erp4/sdk";
import {
  createFakeContext,
  createFakeOrchestrationContext,
  type FakeContextOptions,
  type TestInputItem,
} from "@erp4/sdk/testing";
import type { cardLabGame } from "../../../module.ts";

type Job = (typeof cardLabGame.jobs)[number];

export function input(product: string, attributes: AttributeValues, item_id = `${product}-item`): TestInputItem {
  return { item_id, product, attributes, content: new Uint8Array(), media_type: "text/plain" };
}

export function card(element: string, power: number, cost = 0, rarity = "common"): TestInputItem {
  return input("card", { title: `${element}-${power}`, element, rarity, cost, power });
}

/** A leaf production type run against a fake context; `params` are parsed with the job's own schema first. */
export async function runLeaf(
  job: Job,
  rawParams: unknown,
  options: Omit<FakeContextOptions<unknown>, "params"> = {},
): Promise<ProductionOutput> {
  if (job.kind !== "PRODUCTION" || job.execution !== "LEAF") throw new Error(`${job.type} is not a leaf production`);
  const params = job.params.parse(withRefs(rawParams, options.inputs)) as z.output<typeof job.params>;
  return job.execute(createFakeContext({ ...options, params }) as GameContext<typeof params>, params);
}

export interface RecordedOrchestration {
  readonly output: ProductionOutput;
  /** Step names in call order. */
  readonly steps: readonly string[];
}

/** Runs an orchestrated production; step results go through JSON like a stored checkpoint would. */
export async function runOrchestrated(
  job: Job,
  rawParams: unknown,
  options: Omit<FakeContextOptions<unknown>, "params"> = {},
): Promise<RecordedOrchestration> {
  if (job.kind !== "PRODUCTION" || job.execution !== "ORCHESTRATED")
    throw new Error(`${job.type} is not an orchestrated production`);
  const params = job.params.parse(withRefs(rawParams, options.inputs)) as z.output<typeof job.params>;
  const ctx = createFakeOrchestrationContext({ ...options, params });
  // Step results go through JSON like a stored checkpoint would.
  const step = ctx.step.bind(ctx);
  ctx.step = async (name, work) => step(name, async () => JSON.parse(JSON.stringify(await work())));
  const result = await job.run(ctx, params);
  return { output: typeof result === "function" ? await result(ctx.compute) : result, steps: ctx.steps };
}

/** Each single-item input's id as its role's parameter, unless the test gave one. */
function withRefs(rawParams: unknown, inputs: FakeContextOptions<unknown>["inputs"]): unknown {
  const refs = Object.fromEntries(Object.entries(inputs ?? {}).map(([role, items]) => [role, items[0]?.item_id]));
  return { ...refs, ...(rawParams as Record<string, unknown>) };
}
