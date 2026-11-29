// Test fixtures: images and grids, input items, a compute runner that loads the real task file, and job runners
// against the SDK's fake contexts.
import type { AttributeValues, ComputeTask, Evidence, GameContext, InputItem, ProductionOutput, z } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import {
  createFakeContext,
  createFakeOrchestrationContext,
  type FakeContextOptions,
  type FakeOrchestrationOptions,
} from "@erp4/sdk/testing";
import type { beadBusGame } from "../../../module.ts";
import { artworkPng } from "../../../src/server/index.ts";
import { type Grid, PALETTE } from "../../../src/shared/index.ts";

type Job = (typeof beadBusGame.jobs)[number];

/**
 * A `size`×`size` image on a white background with a coloured disc quadrant pattern: `colors` palette colours in
 * vertical bands inside a margin. Pixelising it to a smaller grid gives a clean artwork.
 */
export function bandsImage(size: number, colors: number): Uint8Array {
  const data = new Uint8Array(size * size * 4).fill(255);
  const margin = Math.floor(size / 8);
  for (let y = margin; y < size - margin; y++)
    for (let x = margin; x < size - margin; x++) {
      const band = Math.min(colors - 1, Math.floor(((x - margin) * colors) / (size - 2 * margin)));
      const [r, g, b] = (PALETTE[band] as (typeof PALETTE)[number]).rgb;
      data.set([r, g, b, 255], (y * size + x) * 4);
    }
  return encodePng({ width: size, height: size, data });
}

export function evidence(id: string, content: Uint8Array): Evidence {
  return { id, media_type: "image/png", content };
}

export function input(
  product: string,
  attributes: AttributeValues,
  content: Uint8Array,
  item_id = `${product}-item`,
): InputItem {
  return {
    item_id,
    product,
    attributes,
    content,
    media_type: product === "artwork" ? "image/png" : "application/json",
  };
}

export function themeInput(theme = "小猫", themeEn = "a cat"): InputItem {
  return input(
    "theme",
    { theme, theme_en: themeEn },
    new TextEncoder().encode(JSON.stringify({ theme, theme_en: themeEn })),
  );
}

export function artworkInput(grid: Grid, title = "小猫"): InputItem {
  const rows = grid;
  const width = rows[0]?.length ?? 0;
  const beads = rows.join("").replaceAll(".", "").length;
  const colors = new Set(rows.join("").replaceAll(".", "")).size;
  return input("artwork", { title, width, height: rows.length, colors, beads }, artworkPng(grid));
}

/**
 * Runs a compute task in-process by loading its real task file (so a wrong `file` or `export` fails the test). The
 * batches finish in a scrambled order (later ones first), never by timers.
 */
export function scrambledCompute(): NonNullable<FakeContextOptions<unknown>["compute"]> {
  return async (task: ComputeTask<unknown, unknown>, taskInput: unknown) => {
    const module = (await import(task.file)) as Record<string, (input: unknown) => unknown>;
    const run = module[task.export];
    if (typeof run !== "function") throw new Error(`task file has no export ${task.export}`);
    const from = (taskInput as { from?: number }).from ?? 0;
    for (let i = 0; i < 10 - ((from / 4) % 10); i++) await Promise.resolve();
    return structuredClone(run(taskInput));
  };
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
  // Step results go through JSON like a stored checkpoint would.
  ctx.step = async (name, work) => step(name, async () => JSON.parse(JSON.stringify(await work())));
  const output = await job.run(ctx, params);
  return { output, steps: ctx.steps, submitted: ctx.submitted };
}

function withRefs(rawParams: unknown, inputs: FakeContextOptions<unknown>["inputs"]): unknown {
  const refs = Object.fromEntries(Object.entries(inputs ?? {}).map(([role, items]) => [role, items[0]?.item_id]));
  return { ...refs, ...(rawParams as Record<string, unknown>) };
}
