// 工具「抽卡预览」（ADR-0027 §8，B2-0017 §1、§4）：给一条付费出图链路、种子和链路参数，返回每张候选抽到的卡与要买的
// 那张图的提示词——就是链路「抽卡」步骤会提交给生图子任务的内容，不花钱。用来花钱前挑种子、改提示词前后逐字对比。
// 只是一层声明：参数按链路自己的格式解析（默认值、校验只有一份），抽卡与提示词调链路同一个函数 `draftCandidates`。
import { defineTool, z } from "@erp4/sdk";
import { OPENAI_BACKDROP, OPENAI_BACKDROP_DRAFT } from "../art/chains/pixel-openai/backdrop.ts";
import { FRAMINGS } from "../art/chains/pixel-openai/look.ts";
import { candidateSeeds, dataVersion, type PaidDraft } from "../art/chains/pixel-openai/orchestrate.ts";
import { PIXEL_OPENAI, PIXEL_OPENAI_DRAFT } from "../art/chains/pixel-openai/pixel-art.ts";
import { OPENAI_SPRITE_ASSET, OPENAI_SPRITE_DRAFT } from "../art/chains/pixel-openai/sprite-openai.ts";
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
    `给一条付费出图链路（${CHAINS.join("、")}）、种子和链路参数，返回每张候选抽到的卡（主体、取景、互动、场景、配饰、配色、颜色数）与要买的那张图的提示词，与链路实际提交的逐字相同。不花钱、不建 Job。`,
    "params 与提交该链路 Job 的参数相同（不含 seed、evidence），按链路的参数格式校验与补默认值；candidates 决定看几张。",
    "分开出图 art_split_openai 的角色层与背景各取 1 张候选、同一个种子：分别用 sprite_openai 与 backdrop_openai、candidates 1 查看。",
    "data_version 是抽签数据（角色池与像素画抽签池）的版本，改了池子同种子会抽到别的卡。",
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
        card: z.strictObject({
          subject: z.string(),
          subject_kind: z.enum(["character", "object"]),
          framing: z.enum(FRAMINGS),
          framing_en: z.string(),
          interaction: z.string().nullable(),
          scene: z.string(),
          accessory: z.string(),
          scheme: z.string(),
          colors: z.int(),
        }),
        prompt: z.string(),
        background: z.enum(["opaque", "transparent"]),
      }),
    ),
  }),
  run: ({ chain, seed, params }) => {
    const { cards, asks } = draftOf(chain).draft(params, seed);
    const seeds = candidateSeeds(seed, cards.length);
    return {
      data_version: dataVersion(),
      candidates: cards.map((card, i) => ({
        seed: String(seeds[i]),
        card: { ...card },
        prompt: (asks[i] as { prompt: string }).prompt,
        background: (asks[i] as { background: "opaque" | "transparent" }).background,
      })),
    };
  },
  examples: [
    { chain: "sprite_openai", seed: 104, params: { candidates: 1 } },
    { chain: "art_pixel_openai", seed: 7, params: { candidates: 2, framing: "half" } },
  ],
});
