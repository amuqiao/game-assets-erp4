// 工具「抽卡预览」（ADR-0027 §8，B2-0017 §1、§4、§7）：给一条付费出图链路、种子和链路参数，返回每张候选抽到的卡、
// 颜色数与发给文本模型的写故事请求；给了故事（`stories`）时再返回拼好的生图提示词，与链路提交的逐字相同。不调模型、
// 不花钱。只是一层声明：参数按链路自己的格式解析，抽卡、写故事请求与拼提示词调链路同一组函数（`paidDraft`）。
import { defineTool, z } from "@erp4/sdk";
import { OPENAI_BACKDROP, OPENAI_BACKDROP_DRAFT } from "../art/chains/pixel-openai/backdrop.ts";
import type { PaidDraft } from "../art/chains/pixel-openai/orchestrate.ts";
import { PIXEL_OPENAI, PIXEL_OPENAI_DRAFT } from "../art/chains/pixel-openai/pixel-art.ts";
import { OPENAI_SPRITE_ASSET, OPENAI_SPRITE_DRAFT } from "../art/chains/pixel-openai/sprite-openai.ts";
import { CARDS, candidateSeeds, cardString } from "../card/index.ts";
import { Seed32 } from "../job-schemas.ts";

const DRAFTS: Readonly<Record<string, PaidDraft>> = {
  [PIXEL_OPENAI.key]: PIXEL_OPENAI_DRAFT,
  [OPENAI_SPRITE_ASSET.key]: OPENAI_SPRITE_DRAFT,
  [OPENAI_BACKDROP.key]: OPENAI_BACKDROP_DRAFT,
};
const CHAINS = Object.keys(DRAFTS) as [string, ...string[]];

const draftOf = (chain: string) => DRAFTS[chain] as PaidDraft;

export const artCardTool = defineTool({
  name: "art_card",
  title: "抽卡预览",
  description: [
    `给一条付费出图链路（${CHAINS.join("、")}）、种子和链路参数，返回每张候选抽到的卡（签=词;）、颜色数与发给文本模型的写故事请求；params 里给了 stories（每张候选一份故事）时再返回拼好的生图提示词，与链路实际提交的逐字相同。不调模型、不花钱、不建 Job。`,
    "params 与提交该链路 Job 的参数相同（不含 seed、evidence），按链路的参数格式校验与补默认值；candidates 决定看几张；card、pools 覆盖抽签。",
    "分开出图 art_split_openai 用种子的第 1 张候选的卡：用 sprite_openai 或 backdrop_openai、candidates 1 查看。",
    "data_version 是数据（卡池、词表、写故事配置与内容规则）的版本，改了数据同种子可能抽到别的卡。",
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
    candidates: z.array(
      z.strictObject({
        seed: z.string().meta({ description: "这张候选的子种子（十进制）" }),
        card: z.string().meta({ description: "卡：非空的签按顺序写成「签=词;」" }),
        colors: z.int(),
        story_request: z.record(z.string(), z.unknown()).meta({ description: "发给 texts.generate 的写故事请求" }),
        prompt: z.string().nullable().meta({ description: "拼好的生图提示词；没给 stories 时为 null" }),
      }),
    ),
  }),
  run: ({ chain, seed, params }) => {
    const { drafted, requests, asks } = draftOf(chain).draft(params, seed);
    const seeds = candidateSeeds(seed, drafted.length);
    return {
      data_version: CARDS.version,
      candidates: drafted.map((d, i) => ({
        seed: String(seeds[i]),
        card: cardString(d.card),
        colors: d.colors,
        story_request: { ...requests[i] },
        prompt: asks === null ? null : (asks[i] as { prompt: string }).prompt,
      })),
    };
  },
  examples: [
    { chain: "sprite_openai", seed: 104, params: { candidates: 1 } },
    { chain: "art_pixel_openai", seed: 7, params: { candidates: 2, pools: { framing: ["framing-half"] } } },
  ],
});
