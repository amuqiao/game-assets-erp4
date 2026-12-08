// 分开出图（B2-0017 §4）：一键跑「角色层 + 背景 → 合成」。同一个种子、每样一张候选，角色层与背景就抽到同一张卡（主体、
// 取景、场景、配色配成一对）；两样都落件后提交合成，产出画作。子任务都是非必需：哪样没出来由这里判定并写明，已落的
// 角色或背景件照样留着，可以另配再合成。复合任务自己不产出，结果列出画作、角色、背景三个件的 id。给了已买原图
// （`sprite_evidence`、`backdrop_evidence`，重放）就转给对应子任务，那一层不买图。
import { choice, defineJob, evidenceRef, z } from "@erp4/sdk";
import { Seed32 } from "../../../job-schemas.ts";
import { COMPOSE } from "../compose/index.ts";
import { OPENAI_BACKDROP } from "./backdrop.ts";
import { PAID_SHAPE } from "./orchestrate.ts";
import { OPENAI_SPRITE_ASSET } from "./sprite-openai.ts";

export const SPLIT_KEY = "art_split_openai";

const SPRITE_TYPE = `bead_bus2.${OPENAI_SPRITE_ASSET.key}`;
const BACKDROP_TYPE = `bead_bus2.${OPENAI_BACKDROP.key}`;
const COMPOSE_TYPE = `bead_bus2.${COMPOSE.key}`;

const { subject_en, framing, quality } = PAID_SHAPE;
const Params = z.strictObject({
  size: choice({ s38x52: "38×52" })
    .default("s38x52")
    .meta({ title: "预设尺寸", description: "只支持 38×52（唯一按竞品标定过的尺寸）" }),
  subject_en,
  framing,
  quality,
  sprite_evidence: evidenceRef()
    .optional()
    .meta({ title: "已买角色原图", description: "重放：给了角色层就不买图（用原 Job 的种子即原来的卡）" }),
  backdrop_evidence: evidenceRef()
    .optional()
    .meta({ title: "已买背景原图", description: "重放：给了背景就不买图（用原 Job 的种子即原来的卡）" }),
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
    "同一个种子各出一张角色层与背景（同卡配对），两样都落件后合成画作；角色或背景没出来时失败并写明，已落的件留着可另配。付费（两张 low 图约 0.012 USD）",
  kind: "COMPOSITE",
  execution: "ORCHESTRATED",
  // 子任务里的合成是 CPU 叶子、角色与背景是编排：不与它们共用一个限流队列（ADR-0015 §3）。
  queue: "jobs.compute_orchestration",
  child_types: [SPRITE_TYPE, BACKDROP_TYPE, COMPOSE_TYPE],
  paid: true,
  errors: ["BEAD_BUS2_NO_CANDIDATE"],
  params: Params,
  result: Result,
  timeout_ms: 900_000,
  async run(ctx, params) {
    const seed = params.seed ?? ctx.seed();
    const common = { size: params.size, candidates: 1, count: 1, seed, quality: params.quality };
    const subject = {
      ...(params.subject_en === undefined ? {} : { subject_en: params.subject_en }),
      ...(params.framing === undefined ? {} : { framing: params.framing }),
    };
    const replay = (id: string | undefined) => (id === undefined ? {} : { evidence: [id] });
    await ctx.submitChild(
      "sprite",
      SPRITE_TYPE,
      { ...common, ...subject, ...replay(params.sprite_evidence) },
      { required: false },
    );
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
