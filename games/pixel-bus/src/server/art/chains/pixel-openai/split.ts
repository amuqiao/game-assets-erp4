// 分层生成只在父任务抽卡、做一次美术设计。子任务接收已确定的设计，不重新解释创意卡。
// 已购原图可按层回放。一层失败时，另一层已落件的素材可独立复用。
import { choice, defineJob, evidenceRef, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { CARDS, CreativeRecord, creativeRef, designRecord, drawIngredients, drawStep } from "../../../card/index.ts";
import { Seed32 } from "../../../job-schemas.ts";
import { TEXTS_GENERATE } from "../../jobs.ts";
import { BACKDROP_THEMES } from "../../procedural/backdrop.ts";
import { backdropProcedural } from "../../procedural/backdrop-job.ts";
import { ART_CRAFT_SIZES, artSizeByKey, layerPalette } from "../../sizes.ts";
import { COMPOSE } from "../compose/index.ts";
import { sizeParam } from "../kit.ts";
import { OPENAI_BACKDROP } from "./backdrop.ts";
import { artDirection, promptBudget, recipeId } from "./direction.ts";
import { PAID_ERRORS, PAID_SHAPE, resolveConcept, writeDesign } from "./orchestrate.ts";
import { OPENAI_SPRITE_ASSET } from "./sprite-openai.ts";

export const SPLIT_KEY = "art_split_openai";

const SPRITE_TYPE = `${JOB_NAMESPACE}.${OPENAI_SPRITE_ASSET.key}`;
const BACKDROP_TYPE = `${JOB_NAMESPACE}.${OPENAI_BACKDROP.key}`;
const COMPOSE_TYPE = `${JOB_NAMESPACE}.${COMPOSE.key}`;

const { brief, quality } = PAID_SHAPE;
/** 角色层与背景共用的设计配置（加载时已校验两者相同）。 */
const DESIGN = CARDS.images.sprite.design;
const Params = z
  .strictObject({
    size: sizeParam(ART_CRAFT_SIZES.art_split_openai, "SCENE"),
    brief,
    creative_card: creativeRef,
    design: designRecord(DESIGN).optional().meta({
      title: "美术设计",
      "x-parameter-role": "ART_DESIGN",
      description: "填写名称、识别主体、主体、背景、配色和设计说明，角色与背景共用这份设计",
    }),
    quality,
    sprite_evidence: evidenceRef().optional().meta({
      title: "复用角色原图",
      "x-parameter-role": "REPLAY_EVIDENCE",
      description: "复用原图可省去角色层的生图费用。要复现原来的内容，请保留当时的种子和描述。",
    }),
    backdrop_theme: choice(BACKDROP_THEMES).optional().meta({
      title: "程序背景主题",
      "x-parameter-role": "SCENE_THEME",
      description: "选择后直接绘制该主题，不购买背景图。留空使用设计生图或已有背景原图。",
    }),
    backdrop_evidence: evidenceRef().optional().meta({
      title: "复用背景原图",
      "x-parameter-role": "SCENE_EVIDENCE",
      description: "复用原图可省去背景的生图费用。要复现原来的内容，请保留当时的种子和描述。",
    }),
    seed: Seed32.optional().meta({
      title: "随机种子",
      description: "共用一次策划和设计。种子复现原料，留空由任务生成。",
    }),
  })
  .refine(
    (p) =>
      !(p.brief && p.creative_card) &&
      !((p.design || (p.sprite_evidence && (p.backdrop_evidence || p.backdrop_theme))) && (p.brief || p.creative_card)),
    {
      path: ["brief"],
      message: "创意简报、已有创意卡、完整设计或全部回放只能选择一种创意来源",
    },
  )
  .refine((p) => p.backdrop_theme === undefined || p.backdrop_evidence === undefined, {
    path: ["backdrop_theme"],
    message: "程序背景与已有背景原图只能选一种",
  });

const Result = z.strictObject({
  artwork: z.string(),
  sprite: z.string(),
  backdrop: z.string(),
  creative: z.strictObject({
    recipe: z.string(),
    card: CreativeRecord.nullable(),
    messages: z.array(z.strictObject({ role: z.string(), content: z.string() })),
    model: z.string().nullable(),
    design: z.record(z.string(), z.string()).nullable(),
  }),
});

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
  title: "分层生成",
  description: "分别制作角色与背景，自动合成画作。背景可选 AI 生成或程序绘制，中间素材可复用。",
  kind: "COMPOSITE",
  products: ["artwork", "sprite", "backdrop"],
  execution: "ORCHESTRATED",
  child_types: [TEXTS_GENERATE, SPRITE_TYPE, BACKDROP_TYPE, backdropProcedural.type, COMPOSE_TYPE],
  paid: true,
  errors: [...PAID_ERRORS, "PIXEL_BUS_ASSET_NOT_ADMITTED", "PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  params: Params,
  result: Result,
  timeout_ms: 1_200_000,
  steps: [{ key: "draw", title: "准备创意输入" }],
  examples: [
    { title: "AI 角色与 AI 背景", background: BACKDROP_TYPE, params: { size: "s38x52", seed: 11 } },
    {
      title: "AI 角色与程序背景",
      background: backdropProcedural.type,
      params: { size: "s38x52", seed: 11, backdrop_theme: "clouds" },
    },
  ].map(({ title, background, params }) => ({
    title,
    params,
    diagram: {
      edges: [
        { source: "step:draw", target: `child:${TEXTS_GENERATE}` },
        { source: `child:${TEXTS_GENERATE}`, target: `child:${SPRITE_TYPE}` },
        { source: `child:${TEXTS_GENERATE}`, target: `child:${background}` },
        { source: `child:${SPRITE_TYPE}`, target: `child:${COMPOSE_TYPE}` },
        { source: `child:${background}`, target: `child:${COMPOSE_TYPE}` },
      ],
    },
  })),
  async run(ctx, params) {
    const seed = params.seed ?? ctx.seed();
    const size = artSizeByKey(params.size);
    const skip = params.sprite_evidence && (params.backdrop_evidence || params.backdrop_theme);
    const ingredients = await drawStep(ctx, () =>
      skip || params.design || params.creative_card ? null : drawIngredients(seed, params.brief),
    );
    const drawn = await resolveConcept(ctx, params.creative_card, ingredients);
    const craft = params.sprite_evidence
      ? "backdrop"
      : params.backdrop_theme || params.backdrop_evidence
        ? "sprite"
        : "split";
    const request = drawn
      ? artDirection(size, craft, drawn, size.colors.max, {
          sprite: promptBudget("sprite", size, seed),
          backdrop: params.backdrop_theme ? layerPalette(size).backgroundDefault : promptBudget("backdrop", size, seed),
          ...(params.backdrop_theme ? { theme: params.backdrop_theme } : {}),
        })
      : null;
    const written = await writeDesign(ctx, params.design, request, size, craft, drawn);
    const design = written?.fields;
    const common = { size: params.size, seed, quality: params.quality };
    const replay = (id: string | undefined) =>
      id === undefined
        ? { design, ...(params.creative_card ? { creative_card: params.creative_card } : {}) }
        : { evidence: id, ...(params.design ? { design: params.design } : {}) };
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
    return {
      artwork,
      sprite,
      backdrop,
      creative: {
        recipe: recipeId(size),
        card: drawn,
        messages: request?.messages.map(({ role, content }) => ({ role, content })) ?? [],
        model: written?.model ?? null,
        design: design ?? null,
      },
    };
  },
});
