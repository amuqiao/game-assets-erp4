// 分开出图（B2-0017 §4）：一键跑「角色层 + 背景 → 合成」。先按种子抽一张卡、写一次故事（step draw、子 Job story），再把
// 完整的卡与这份故事转给角色层与背景（两个单张、同一个种子），两层是同一张卡、同一个故事；两样都落件后提交合成，产出画作。子任务都是非必需：哪样没出来由这里判定并写明，已落的
// 角色或背景件照样留着，可以另配再合成。复合任务自己不产出，结果列出画作、角色、背景三个件的 id。给了已买原图
// （`sprite_evidence`、`backdrop_evidence`，重放）就转给对应子任务，那一层不买图。

import { choice, defineJob, evidenceRef, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { CARDS, cardOverride, cardSeed, drawCard, StoryRecord, storyRequest } from "../../../card/index.ts";
import { Seed32 } from "../../../job-schemas.ts";
import { TEXTS_GENERATE } from "../../jobs.ts";
import { BACKDROP_THEMES } from "../../procedural/backdrop.ts";
import { backdropProcedural } from "../../procedural/backdrop-job.ts";
import { ART_CRAFT_SIZES, artSizeByKey } from "../../sizes.ts";
import { COMPOSE } from "../compose/index.ts";
import { OPENAI_BACKDROP } from "./backdrop.ts";
import { drawStep, PAID_ERRORS, PAID_SHAPE, writeStory } from "./orchestrate.ts";
import { OPENAI_SPRITE_ASSET } from "./sprite-openai.ts";

export const SPLIT_KEY = "art_split_openai";

const SPRITE_TYPE = `${JOB_NAMESPACE}.${OPENAI_SPRITE_ASSET.key}`;
const BACKDROP_TYPE = `${JOB_NAMESPACE}.${OPENAI_BACKDROP.key}`;
const COMPOSE_TYPE = `${JOB_NAMESPACE}.${COMPOSE.key}`;

const { card, pools, quality } = PAID_SHAPE;
/** 角色层与背景共用的故事配置（加载时已校验两者相同）。 */
const STORY = CARDS.images.sprite.story;
const Params = z
  .strictObject({
    size: choice(
      Object.fromEntries(
        ART_CRAFT_SIZES.art_split_openai.map((key) => [key, `${artSizeByKey(key).width}×${artSizeByKey(key).height}`]),
      ),
    )
      .default("s38x52")
      .meta({ title: "预设尺寸", description: "只支持 38×52（唯一按竞品标定过的尺寸）" }),
    card,
    pools,
    story: StoryRecord.optional().meta({
      title: "故事",
      description: "写好的故事（字段名 → 文字）：给了就不调文本模型；重放或比较模板时照抄原 Job 报告里的故事",
    }),
    quality,
    sprite_evidence: evidenceRef().optional().meta({
      title: "已买角色原图",
      description: "重放：给了角色层就不买图（用原 Job 的种子即原来的卡，再给原来的故事）",
    }),
    backdrop_theme: choice(BACKDROP_THEMES).optional().meta({
      title: "程序背景主题",
      description: "选择后直接绘制该主题，不购买背景图。留空使用故事生图或已有背景原图。",
    }),
    backdrop_evidence: evidenceRef().optional().meta({
      title: "已买背景原图",
      description: "重放：给了背景就不买图（用原 Job 的种子即原来的卡，再给原来的故事）",
    }),
    seed: Seed32.optional().meta({
      title: "种子",
      description: "角色层与背景共用，同种子同卡；不填取任务自带的种子",
    }),
  })
  .refine((p) => p.backdrop_theme === undefined || p.backdrop_evidence === undefined, {
    path: ["backdrop_theme"],
    message: "程序背景与已有背景原图只能选一种",
  });

const Result = z.strictObject({ artwork: z.string(), sprite: z.string(), backdrop: z.string() });

/** 子任务的这些失败码原样转出（重试结果不变或不该重试）；其余（买图失败、被取消）记 `PIXEL_BUS_NO_CANDIDATE`。 */
const PASSED_ON = ["PIXEL_BUS_ASSET_NOT_ADMITTED", "PIXEL_BUS_ARTWORK_NOT_ADMITTED", "IMAGE_PURCHASE_HALTED"] as const;

/** 没出来的子任务：原因与失败码。 */
interface Missing {
  readonly why: string[];
  readonly codes: string[];
}

/** 失败码：子任务里第一个要原样转出的码，没有即 `PIXEL_BUS_NO_CANDIDATE`。 */
const failCode = (missing: Missing) =>
  PASSED_ON.find((code) => missing.codes.includes(code)) ?? "PIXEL_BUS_NO_CANDIDATE";

/** 子任务的唯一一个件；没成功时为 null，原因与码记进 `missing`。 */
function producedId(
  outcome: { state: string; result?: unknown; code?: string } | undefined,
  what: string,
  missing: Missing,
): string | null {
  if (outcome === undefined) throw new Error(`awaitChildren returned no outcome for ${what}`);
  if (outcome.state !== "SUCCEEDED") {
    missing.why.push(`${what}${outcome.state === "CANCELED" ? "被取消" : "失败"}（${outcome.code}）`);
    if (outcome.code !== undefined) missing.codes.push(outcome.code);
    return null;
  }
  const { items } = z.strictObject({ items: z.array(z.looseObject({ item_id: z.string() })) }).parse(outcome.result);
  if (items.length !== 1) throw new Error(`${what} produced ${items.length} items, expected 1`);
  return (items[0] as { item_id: string }).item_id;
}

export const artSplitOpenai = defineJob({
  type: `${JOB_NAMESPACE}.${SPLIT_KEY}`,
  title: "OpenAI 分开出图",
  description:
    "按种子抽一张卡、写一次故事，角色层与背景各出一张（同卡同故事，也可指定程序背景免买一张），两样都落件后合成画作；角色或背景没出来时失败并写明，已落的件留着可另配。付费（两张 low 图约 0.012 USD）",
  kind: "COMPOSITE",
  products: ["artwork", "sprite", "backdrop"],
  execution: "ORCHESTRATED",
  // 子任务里的合成是 CPU 叶子、角色与背景是编排：不与它们共用一个限流队列（ADR-0015 §3）。
  queue: "jobs.compute_orchestration",
  child_types: [TEXTS_GENERATE, SPRITE_TYPE, BACKDROP_TYPE, backdropProcedural.type, COMPOSE_TYPE],
  paid: true,
  errors: [...PAID_ERRORS, "PIXEL_BUS_ASSET_NOT_ADMITTED", "PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  params: Params,
  result: Result,
  timeout_ms: 1_200_000,
  steps: [{ key: "draw", title: "抽卡" }],
  async run(ctx, params) {
    const seed = params.seed ?? ctx.seed();
    const size = artSizeByKey(params.size);
    const drawn = await drawStep(ctx, () =>
      drawCard(CARDS, cardSeed(seed), { card: params.card, pools: params.pools }),
    );
    // 两层都重放就不用故事；否则用给的故事，没给就写一份。
    const written = await writeStory(
      ctx,
      STORY,
      params.story,
      params.sprite_evidence !== undefined &&
        (params.backdrop_evidence !== undefined || params.backdrop_theme !== undefined),
      () =>
        storyRequest(CARDS, STORY, drawn, {
          width: size.width,
          height: size.height,
          composition: size.composition === "SUBJECT" ? "transparent" : "filled",
          brief: null,
        }),
    );
    const story = written?.fields;
    const common = {
      size: params.size,
      seed,
      quality: params.quality,
      ...(params.story !== undefined && params.card === undefined ? {} : { card: cardOverride(drawn) }),
      ...(story === undefined ? {} : { story }),
    };
    const replay = (id: string | undefined) => (id === undefined ? {} : { evidence: id });
    await ctx.submitChild("sprite", SPRITE_TYPE, { ...common, ...replay(params.sprite_evidence) }, { required: false });
    if (params.backdrop_theme !== undefined) {
      await ctx.submitChild(
        "backdrop",
        backdropProcedural.type,
        { size: params.size, theme: params.backdrop_theme, seed },
        { required: false },
      );
    } else
      await ctx.submitChild(
        "backdrop",
        BACKDROP_TYPE,
        { ...common, ...replay(params.backdrop_evidence) },
        { required: false },
      );
    const layers = await ctx.awaitChildren(["sprite", "backdrop"]);
    const missing: Missing = { why: [], codes: [] };
    const sprite = producedId(layers.children.sprite, "角色层", missing);
    const backdrop = producedId(layers.children.backdrop, "背景", missing);
    if (sprite === null || backdrop === null) {
      const kept = [sprite === null ? null : `角色 ${sprite}`, backdrop === null ? null : `背景 ${backdrop}`].filter(
        (s) => s !== null,
      );
      return ctx.fail(
        failCode(missing),
        `${missing.why.join("；")}${kept.length > 0 ? `；已落的件：${kept.join("、")}` : ""}`,
      );
    }
    await ctx.submitChild("compose", COMPOSE_TYPE, { size: params.size, sprite, backdrop, seed }, { required: false });
    const composed = await ctx.awaitChildren(["compose"]);
    const artwork = producedId(composed.children.compose, "合成", missing);
    if (artwork === null)
      return ctx.fail(failCode(missing), `${missing.why.join("；")}；已落的件：角色 ${sprite}、背景 ${backdrop}`);
    return { artwork, sprite, backdrop };
  },
});
