// 分开出图（B2-0017 §4）：一键跑「角色层 + 背景 → 合成」。先按种子抽一张卡、写一次故事（step draw、子 Job story），再把
// 完整的卡与这份故事转给角色层与背景（每样一张候选、同一个种子），两层是同一张卡、同一个故事；两样都落件后提交合成，产出画作。子任务都是非必需：哪样没出来由这里判定并写明，已落的
// 角色或背景件照样留着，可以另配再合成。复合任务自己不产出，结果列出画作、角色、背景三个件的 id。给了已买原图
// （`sprite_evidence`、`backdrop_evidence`，重放）就转给对应子任务，那一层不买图。
import { choice, defineJob, evidenceRef, z } from "@erp4/sdk";
import {
  CARDS,
  candidateSeeds,
  cardOverride,
  checkStory,
  drawCard,
  NoWordsError,
  StoryRecord,
  storyRequest,
} from "../../../card/index.ts";
import { Seed32 } from "../../../job-schemas.ts";
import { TEXTS_GENERATE, TextsResult } from "../../jobs.ts";
import { artSizeByKey } from "../../sizes.ts";
import { COMPOSE } from "../compose/index.ts";
import { OPENAI_BACKDROP } from "./backdrop.ts";
import { PAID_SHAPE } from "./orchestrate.ts";
import { OPENAI_SPRITE_ASSET } from "./sprite-openai.ts";

export const SPLIT_KEY = "art_split_openai";

const SPRITE_TYPE = `bead_bus2.${OPENAI_SPRITE_ASSET.key}`;
const BACKDROP_TYPE = `bead_bus2.${OPENAI_BACKDROP.key}`;
const COMPOSE_TYPE = `bead_bus2.${COMPOSE.key}`;

const { card, pools, quality } = PAID_SHAPE;
/** 角色层与背景共用的故事配置（加载时已校验两者相同）。 */
const STORY = CARDS.images.sprite.story;
const STORY_KEY = "story";
const Params = z.strictObject({
  size: choice({ s38x52: "38×52" })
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
  backdrop_evidence: evidenceRef().optional().meta({
    title: "已买背景原图",
    description: "重放：给了背景就不买图（用原 Job 的种子即原来的卡，再给原来的故事）",
  }),
  seed: Seed32.optional().meta({
    title: "种子",
    description: "角色层与背景共用，同种子同卡；不填取任务自带的种子",
  }),
});

const Result = z.strictObject({ artwork: z.string(), sprite: z.string(), backdrop: z.string() });

/** 子任务的唯一一个件；没成功时为 null，原因记进 `why`。 */
function producedId(
  outcome: { state: string; result?: unknown; code?: string } | undefined,
  what: string,
  why: string[],
): string | null {
  if (outcome === undefined) throw new Error(`awaitChildren returned no outcome for ${what}`);
  if (outcome.state !== "SUCCEEDED") {
    why.push(`${what}${outcome.state === "CANCELED" ? "被取消" : "失败"}（${outcome.code}）`);
    return null;
  }
  const { items } = z.strictObject({ items: z.array(z.looseObject({ item_id: z.string() })) }).parse(outcome.result);
  if (items.length !== 1) throw new Error(`${what} produced ${items.length} items, expected 1`);
  return (items[0] as { item_id: string }).item_id;
}

export const artSplitOpenai = defineJob({
  type: `bead_bus2.${SPLIT_KEY}`,
  title: "OpenAI 分开出图",
  description:
    "按种子抽一张卡、写一次故事，角色层与背景各出一张（同卡同故事），两样都落件后合成画作；角色或背景没出来时失败并写明，已落的件留着可另配。付费（两张 low 图约 0.012 USD）",
  kind: "COMPOSITE",
  execution: "ORCHESTRATED",
  // 子任务里的合成是 CPU 叶子、角色与背景是编排：不与它们共用一个限流队列（ADR-0015 §3）。
  queue: "jobs.compute_orchestration",
  child_types: [TEXTS_GENERATE, SPRITE_TYPE, BACKDROP_TYPE, COMPOSE_TYPE],
  paid: true,
  errors: ["BEAD_BUS2_NO_CANDIDATE", "BEAD_BUS2_NO_WORDS", "BEAD_BUS2_WRITE_FAILED", "BEAD_BUS2_WRITE_INVALID"],
  params: Params,
  result: Result,
  timeout_ms: 1_200_000,
  steps: [{ key: "draw", title: "抽卡" }],
  async run(ctx, params) {
    const seed = params.seed ?? ctx.seed();
    const size = artSizeByKey(params.size);
    const drawn = await ctx.step("draw", async () => {
      try {
        const subseed = candidateSeeds(seed, 1)[0] as bigint;
        return { ok: true as const, card: drawCard(CARDS, subseed, { card: params.card, pools: params.pools }) };
      } catch (error) {
        if (error instanceof NoWordsError) return { ok: false as const, slot: error.slot };
        throw error;
      }
    });
    if (!drawn.ok) return ctx.fail("BEAD_BUS2_NO_WORDS", `签 ${drawn.slot} 没有可抽的词（所选池的词都被禁用了）`);
    // 两层都重放就不用故事；否则用给的故事，没给就写一份。
    let story: Record<string, string> | undefined = params.story;
    if (story === undefined && (params.sprite_evidence === undefined || params.backdrop_evidence === undefined)) {
      const request = storyRequest(CARDS, STORY, drawn.card, {
        width: size.width,
        height: size.height,
        composition: size.composition === "SUBJECT" ? "transparent" : "filled",
        brief: null,
      });
      await ctx.submitChild(STORY_KEY, TEXTS_GENERATE, { ...request }, { required: false });
      const child = (await ctx.awaitChildren([STORY_KEY])).children[STORY_KEY];
      if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${STORY_KEY}`);
      if (child.state !== "SUCCEEDED") return ctx.fail("BEAD_BUS2_WRITE_FAILED", `${STORY_KEY} ${child.code}`);
      const checked = checkStory(CARDS, STORY, TextsResult.parse(child.result).output);
      if (!checked.ok) return ctx.fail("BEAD_BUS2_WRITE_INVALID", checked.reasons.join("\n"));
      story = checked.fields;
    }
    const common = {
      size: params.size,
      candidates: 1,
      count: 1,
      seed,
      quality: params.quality,
      card: cardOverride(drawn.card),
      ...(story === undefined ? {} : { stories: [story] }),
    };
    const replay = (id: string | undefined) => (id === undefined ? {} : { evidence: [id] });
    await ctx.submitChild("sprite", SPRITE_TYPE, { ...common, ...replay(params.sprite_evidence) }, { required: false });
    await ctx.submitChild(
      "backdrop",
      BACKDROP_TYPE,
      { ...common, ...replay(params.backdrop_evidence) },
      { required: false },
    );
    const layers = await ctx.awaitChildren(["sprite", "backdrop"]);
    const why: string[] = [];
    const sprite = producedId(layers.children.sprite, "角色层", why);
    const backdrop = producedId(layers.children.backdrop, "背景", why);
    if (sprite === null || backdrop === null) {
      const kept = [sprite === null ? null : `角色 ${sprite}`, backdrop === null ? null : `背景 ${backdrop}`].filter(
        (s) => s !== null,
      );
      return ctx.fail(
        "BEAD_BUS2_NO_CANDIDATE",
        `${why.join("；")}${kept.length > 0 ? `；已落的件：${kept.join("、")}` : ""}`,
      );
    }
    await ctx.submitChild("compose", COMPOSE_TYPE, { size: params.size, sprite, backdrop, seed }, { required: false });
    const composed = await ctx.awaitChildren(["compose"]);
    const artwork = producedId(composed.children.compose, "合成", why);
    if (artwork === null)
      return ctx.fail("BEAD_BUS2_NO_CANDIDATE", `${why.join("；")}；已落的件：角色 ${sprite}、背景 ${backdrop}`);
    return { artwork, sprite, backdrop };
  },
});
