// 工具「抽卡预览」（ADR-0027 §8，B2-0017 §1、§4、§7）：给一条付费单张链路、种子和链路参数，返回这个种子抽到的卡、
// 颜色数与发给文本模型的美术设计请求；给了设计（`design`）时跳过抽卡与文字请求，返回拼好的生图提示词，与链路提交的逐字相同。不调模型、
// 不花钱。只是一层声明：参数按链路自己的格式解析，抽卡、美术设计请求与拼提示词调链路同一组函数（`paidDraft`）。
import { defineTool, z } from "@erp4/sdk";
import type { PaidDraft } from "../art/chains/pixel-openai/orchestrate.ts";
import { PAID_CHAINS } from "../art/chains/pixel-openai/paid-chains.ts";
import { CARDS, cardString } from "../card/index.ts";
import { Seed32 } from "../job-schemas.ts";

/** 付费链路清单里的每一条（`paid-chains.ts`）。 */
const DRAFTS: Readonly<Record<string, PaidDraft>> = Object.fromEntries(PAID_CHAINS.map((c) => [c.info.key, c.draft]));
const CHAINS = Object.keys(DRAFTS) as [string, ...string[]];

const draftOf = (chain: string) => DRAFTS[chain] as PaidDraft;

export const artCardTool = defineTool({
  name: "art_card",
  title: "创意与美术设计预览",
  description: [
    `给一条付费单张出图链路（${CHAINS.join("、")}）、种子和链路参数，返回这个种子抽到的卡（签=词;）、颜色数与发给文本模型的美术设计请求；params 里给了 design 时跳过抽卡与文字请求，返回拼好的生图提示词，与链路实际提交的逐字相同。不调模型、不花钱、不建 Job。`,
    "params 与提交该链路 Job 的参数相同（不含 seed、evidence），按链路的参数格式校验与补默认值；card、pools 覆盖抽签。",
    "批量的第 i 张：用批量结果或报告里该条目的种子查看；分层生成同种子同卡，联合设计请求以分层父任务为准。",
    "data_version 是数据（卡池、词表、美术设计配置与内容规则）的版本，改了数据同种子可能抽到别的卡。",
  ].join("\n"),
  input: z
    .strictObject({
      chain: z.enum(CHAINS).meta({ description: "付费出图链路的键" }),
      seed: Seed32.meta({ description: "种子（同提交 Job 时的 seed）" }),
      params: z.record(z.string(), z.unknown()).default({}).meta({ description: "链路参数（不含 seed、evidence）" }),
    })
    .superRefine((input, issue) => {
      for (const key of ["seed", "evidence"])
        if (key in input.params)
          issue.addIssue({ code: "custom", path: ["params", key], message: `${key} 不在 params 里给` });
      const parsed = draftOf(input.chain).params.safeParse({ ...input.params, seed: input.seed });
      if (!parsed.success)
        for (const i of parsed.error.issues)
          issue.addIssue({ code: "custom", path: ["params", ...i.path], message: i.message });
    }),
  output: z.strictObject({
    data_version: z.string(),
    card: z.string().nullable().meta({ description: "卡：非空的签按顺序写成「签=词;」" }),
    colors: z.int(),
    recipe: z.string(),
    design_request: z
      .record(z.string(), z.unknown())
      .nullable()
      .meta({ description: "发给 texts.generate 的美术设计请求" }),
    prompt: z.string().nullable().meta({ description: "拼好的生图提示词；没给 design 时为 null" }),
  }),
  run: ({ chain, seed, params }) => {
    const { drafted, request, ask, recipe } = draftOf(chain).draft(params, seed);
    return {
      data_version: CARDS.version,
      card: drafted.card.length ? cardString(drafted.card) : null,
      colors: drafted.colors,
      recipe,
      design_request: request === null ? null : { ...request },
      prompt: ask === null ? null : ask.prompt,
    };
  },
  examples: [
    { chain: "sprite_openai", seed: 104, params: {} },
    { chain: "art_pixel_openai", seed: 7, params: { pools: { framing: ["framing-half"] } } },
  ],
});
