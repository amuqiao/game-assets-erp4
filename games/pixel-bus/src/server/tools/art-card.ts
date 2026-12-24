import { defineTool, z } from "@erp4/sdk";
import type { PaidDraft } from "../art/chains/pixel-openai/orchestrate.ts";
import { PAID_CHAINS } from "../art/chains/pixel-openai/paid-chains.ts";
import { CARDS, Ingredients } from "../card/index.ts";
import { Seed32 } from "../job-schemas.ts";

/** 付费链路清单里的每一条（`paid-chains.ts`）。 */
const DRAFTS: Readonly<Record<string, PaidDraft>> = Object.fromEntries(PAID_CHAINS.map((c) => [c.info.key, c.draft]));
const CHAINS = Object.keys(DRAFTS) as [string, ...string[]];

const draftOf = (chain: string) => DRAFTS[chain] as PaidDraft;

export const artCardTool = defineTool({
  name: "art_card",
  title: "创意原料与提示词预览",
  description:
    "按种子、链路和简报返回创意原料与策划模型请求。直接提供美术设计时预览最终生图提示词。不读库存，不调用模型，不创建任务。",
  input: z
    .strictObject({
      chain: z.enum(CHAINS).meta({ description: "付费出图链路的键" }),
      seed: Seed32.meta({ description: "种子（同提交 Job 时的 seed）" }),
      params: z
        .record(z.string(), z.unknown())
        .default({})
        .meta({ description: "链路参数（不含 seed、evidence、creative_card）" }),
    })
    .superRefine((input, issue) => {
      for (const key of ["seed", "evidence", "creative_card"])
        if (key in input.params)
          issue.addIssue({ code: "custom", path: ["params", key], message: `${key} 不在 params 里给` });
      const parsed = draftOf(input.chain).params.safeParse({ ...input.params, seed: input.seed });
      if (!parsed.success)
        for (const i of parsed.error.issues)
          issue.addIssue({ code: "custom", path: ["params", ...i.path], message: i.message });
    }),
  output: z.strictObject({
    data_version: z.string(),
    ingredients: Ingredients.nullable(),
    colors: z.int(),
    recipe: z.string(),
    concept_request: z
      .record(z.string(), z.unknown())
      .nullable()
      .meta({ description: "发给 texts.generate 的创意策划请求" }),
    prompt: z.string().nullable().meta({ description: "拼好的生图提示词；没给 design 时为 null" }),
  }),
  run: ({ chain, seed, params }) => {
    const { drafted, request, ask, recipe } = draftOf(chain).draft(params, seed);
    return {
      data_version: CARDS.version,
      ingredients: drafted.ingredients,
      colors: drafted.colors,
      recipe,
      concept_request: request === null ? null : { ...request },
      prompt: ask === null ? null : ask.prompt,
    };
  },
  examples: [
    { chain: "sprite_openai", seed: 104, params: {} },
    { chain: "art_pixel_openai", seed: 7, params: { brief: { subject: "sandwich", direction: "personify" } } },
  ],
});
