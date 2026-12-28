import { choice, defineJob, z } from "@erp4/sdk";
import { GAME_ID, JOB_NAMESPACE } from "../shared/game.ts";
import { productionUsageParam } from "./content-usage.ts";
import { TITLE_FONT_SHA256, TITLE_SOURCE_SHA256 } from "./title-release.ts";

export const TitleParams = z.strictObject({
  production_usage: productionUsageParam,
  text: z
    .string()
    .regex(/^[一-鿿]{2,10}$/)
    .meta({ title: "游戏名称", description: "输入 2–10 个汉字，长标题自动分行。" }),
  style: choice({ marshmallow: "棉花糖粗边", toy: "立体玩具", candy: "亮面糖果" })
    .default("marshmallow")
    .meta({ title: "标题造型", type: "string" }),
  palette: choice({ original: "造型原色", mint: "薄荷柠檬" })
    .default("original")
    .meta({ title: "配色", type: "string" }),
  width: z.int().min(64).max(2048).default(768).meta({ title: "画布宽度（像素）", "x-parameter-role": "TUNING" }),
  height: z.int().min(64).max(2048).default(320).meta({ title: "画布高度（像素）", "x-parameter-role": "TUNING" }),
});

export const homeTitleJob = defineJob({
  type: `${JOB_NAMESPACE}.home_title`,
  title: "三维标题制作",
  description: "输入游戏名称，制作三维造型并渲染透明标题图。可调整造型与配色，默认适配游戏首页。",
  kind: "PRODUCTION",
  visibility: "PUBLIC",
  execution: "LEAF",
  product: "ui_image",
  max_items: 1,
  params: TitleParams,
  examples: [{ title: "首页标题", params: { text: "拼了个车" } }],
  model_builder: {
    id: "home_title",
    version: 1,
    source_sha256: TITLE_SOURCE_SHA256,
    params: ({ text, style, palette, width, height }) => ({ text, style, palette, width, height }),
    bake: {
      operation: "TITLE",
      delivery: ({ text, style, width, height }, bounds) => ({
        text,
        style,
        size: [width, height],
        bounds: [...bounds],
        font: TITLE_FONT_SHA256,
      }),
      modelAttributes: ({ text }) => ({
        name: `${text}标题`,
        origin: `${GAME_ID}/home_title@1 sha256:${TITLE_SOURCE_SHA256}`,
        license: "项目原创造型，字形源自 ZCOOL KuaiLe (SIL OFL 1.1)。",
      }),
    },
  },
  async execute(ctx, p) {
    if (!ctx.readModelRender) throw Error("Missing title bake");
    const { png, width, height } = await ctx.readModelRender();
    if (width !== p.width || height !== p.height) throw Error("Unexpected title size");
    return {
      items: [
        {
          attributes: {
            target_slot: "home.title",
            production_usage: p.production_usage,
            frames: 1,
            frame_width: width,
            slice_top: 0,
            slice_right: 0,
            slice_bottom: 0,
            slice_left: 0,
          },
          content: { media_type: "image/png", bytes: png },
        },
      ],
    };
  },
});
