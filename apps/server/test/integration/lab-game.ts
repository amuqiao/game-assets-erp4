// A test-only game beside the example, steered from the test (the worker runs in this process): a chip production that
// fails while its title is in `control.failing` and waits while it is in `control.gates`, a MATCHED batch of chips, and a
// ranking batch that recommends the strongest chips across its entries (ADR-0015 §7).
import { defineErrors, defineGame, defineJob, definePreference, defineProduct, itemRef, z } from "@erp4/sdk";

export const control = {
  failing: new Set<string>(),
  gates: new Map<string, Promise<void>>(),
};

/** Holds every chip titled `title` until the returned function is called. */
export function gate(title: string): () => void {
  let open: () => void = () => {};
  control.gates.set(
    title,
    new Promise<void>((resolve) => {
      open = resolve;
    }),
  );
  return () => {
    control.gates.delete(title);
    open();
  };
}

const chip = defineProduct({
  id: "chip",
  title: "芯片",
  attributes: [
    { name: "title", title: "标题", type: "STRING", required: true, source: "GIVEN", key: true },
    { name: "power", title: "功率", type: "INTEGER", required: true, source: "GIVEN" },
  ],
  title_attribute: "title",
  media: { content: ["text/plain"] },
  sources: [{ role: "base", title: "底片", product: "chip", required: false }],
  default_grades: [{ id: "strong", title: "强", groups: [[{ attribute: "power", op: "RANGE", value: { min: 5 } }]] }],
});

const Chip = z.strictObject({
  title: z.string().min(1).meta({ title: "名称" }),
  power: z.int().min(0).meta({ title: "强度" }),
  base: itemRef("chip").optional().meta({ title: "底片" }),
});

const chipsMake = defineJob({
  type: "chips.make",
  title: "做芯片",
  description: "做一片芯片",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "chip",
  inputs: ["base"],
  max_items: 1,
  params: Chip,
  errors: ["LAB_FLAKY"],
  async execute(ctx, params) {
    await control.gates.get(params.title);
    if (control.failing.has(params.title)) ctx.fail("LAB_FLAKY", params.title);
    const base = await ctx.readOptionalInput("base");
    const text = `${params.title}:${params.power}${base === null ? "" : `<-${new TextDecoder().decode(base.content)}`}`;
    return {
      items: [
        {
          attributes: { title: params.title, power: params.power },
          content: { bytes: new TextEncoder().encode(text), media_type: "text/plain" },
        },
      ],
    };
  },
});

const chipsBatch = defineJob({
  type: "chips.batch",
  title: "批量做芯片",
  description: "每条做一片，只选交强芯片",
  kind: "BATCH",
  entry_type: "chips.make",
  select: "MATCHED",
  params: z.strictObject({ chips: z.array(Chip).min(1).max(50).meta({ title: "各片" }) }),
  plan: (params) => params.chips,
});

/** Strongest first (power descending), ties in entry order. */
const strongest = definePreference({
  id: "strongest_chip",
  title: "最强优先",
  description: "按功率从高到低，同功率保持条目顺序",
  rank: (candidates) =>
    [...candidates]
      .sort((a, b) => (b.attributes.power as number) - (a.attributes.power as number) || a.index - b.index)
      .map((c) => c.index),
});

const chipsRanked = defineJob({
  type: "chips.ranked",
  title: "批量做芯片并推荐",
  description: "每条做一片，全部做完按功率推荐前几片",
  kind: "BATCH",
  entry_type: "chips.make",
  select: "ALL",
  ranking: { recommend: 1, preferences: { allowed: [strongest.id], default: strongest.id } },
  params: z.strictObject({ chips: z.array(Chip).min(1).max(50).meta({ title: "各片" }) }),
  plan: (params) => params.chips,
});

export const labGame = defineGame({
  id: "lab",
  title: "实验",
  errorPrefix: "LAB",
  products: [chip],
  jobs: [chipsMake, chipsBatch, chipsRanked],
  preferences: [strongest],
  errors: defineErrors([{ code: "LAB_FLAKY", status: null, title: "实验：暂时失败", retryable: true }]),
});
