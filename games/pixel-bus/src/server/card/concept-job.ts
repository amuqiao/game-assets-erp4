import { defineJob, type OrchestrationContext, type ProductionOutput, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { high32, splitMix64 } from "../../shared/index.ts";
import { TEXTS_GENERATE } from "../art/jobs.ts";
import { reportFile } from "../art/report.ts";
import { Seed32 } from "../job-schemas.ts";
import { drawStep, ingredientSummary, planConcept } from "./concept.ts";
import { drawIngredients } from "./draw.ts";
import { cardShape } from "./params.ts";

export const CreativeCardParams = z.strictObject({
  seed: Seed32.optional().meta({ title: "抽取种子", description: "固定原料抽取；模型输出仍可能不同" }),
  ...cardShape("CREATIVE_BRIEF"),
});

type Params = z.output<typeof CreativeCardParams>;

/** 文本策划落成独立库存件，正文保存完整输入与结果，后续生产按件身份复用。 */
export async function makeCreativeCard(ctx: OrchestrationContext<Params>, params: Params): Promise<ProductionOutput> {
  const ingredients = await drawStep(ctx, () => drawIngredients(params.seed ?? ctx.seed(), params.brief));
  const record = await planConcept(ctx, ingredients);
  const titles: Readonly<Record<string, string>> = {
    title: "名称",
    subject: "主体",
    summary_zh: "创意说明",
    concept: "画面故事",
    action: "动作",
    props: "道具",
    environment: "环境",
    emotion: "情绪",
  };
  return {
    items: [
      {
        attributes: {},
        content: { media_type: "application/json", bytes: new TextEncoder().encode(JSON.stringify(record)) },
        report: reportFile({
          blocks: [
            { kind: "LIST", title: record.concept.title, entries: [record.concept.summary_zh] },
            {
              kind: "TABLE",
              title: "创意内容",
              columns: [
                { key: "field", label: "内容" },
                { key: "text", label: "说明" },
              ],
              rows: Object.entries(record.concept).map(([field, text]) => ({ field: titles[field] ?? field, text })),
            },
            {
              kind: "SECTION",
              title: "生产依据",
              summary: `抽取种子 ${ingredients.seed}，词库与抽取版本 ${ingredients.vocab_version}`,
              collapsed: true,
              blocks: [
                { kind: "LIST", title: "模型", entries: [record.model] },
                { kind: "LIST", title: "原料与要求", entries: ingredientSummary(ingredients) },
              ],
            },
          ],
        }),
      },
    ],
  };
}

export const creativeCardMake = defineJob({
  type: `${JOB_NAMESPACE}.creative_card_make`,
  title: "创意卡策划",
  description: "从开放词库抽取主体，结合指定方向与要求策划一张创意卡。只调用文字模型，可重复用于不同画幅。",
  kind: "PRODUCTION",
  product: "creative_card",
  execution: "ORCHESTRATED",
  paid: true,
  max_items: 1,
  child_types: [TEXTS_GENERATE],
  errors: ["PIXEL_BUS_NO_WORDS", "PIXEL_BUS_WRITE_FAILED", "PIXEL_BUS_WRITE_INVALID"],
  params: CreativeCardParams,
  steps: [{ key: "draw", title: "抽取主体与灵感" }],
  examples: [
    {
      title: "从主体策划创意卡",
      params: { seed: 7, brief: { strategy: "free", subject: "sandwich" } },
      diagram: { edges: [{ source: "step:draw", target: `child:${TEXTS_GENERATE}` }] },
    },
  ],
  run: makeCreativeCard,
});

export const creativeCardBatch = defineJob({
  type: `${JOB_NAMESPACE}.creative_card_make_batch`,
  title: "创意卡策划（批量）",
  description: "按同一份创意要求策划多张候选卡，每张保存独立的抽取种子与模型结果。",
  kind: "BATCH",
  paid: true,
  entry_type: creativeCardMake.type,
  select: "ALL",
  params: CreativeCardParams.extend({
    seed: Seed32.meta({ title: "批量种子", description: "派生每张卡的独立种子；增加张数不改变前面各张的种子" }),
    n: z.int().min(1).max(20).default(4).meta({ title: "生成数量", description: "每张创意卡调用一次文字模型" }),
  }),
  examples: [{ title: "策划两张候选", params: { seed: 7, n: 2 } }],
  plan(params) {
    return splitMix64(BigInt(params.seed), params.n).map((seed) => ({
      seed: high32(seed),
      ...(params.brief === undefined ? {} : { brief: params.brief }),
    }));
  },
});
