// E1 按 source-over 语义盖角色层，复用现有合成器固定角色色、补轮廓并分配背景色预算。
// https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Compositing
// https://pngquant.org/lib/ 固定颜色预算的参考，实际复用游戏内 composeLayers。
import { defineJob, z } from "@erp4/sdk";
import { EMPTY_CELL, PALETTE } from "../../../../shared/core/palette.ts";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import type { Grid } from "../../image.ts";
import { step } from "../../report-parts.ts";
import { artSizeByKey, LAB_SIZES } from "../../sizes.ts";
import { composeLayers } from "../compose/index.ts";
import { type ChainInfo, finishSingle, sizeParam } from "../kit.ts";
import { Drawing, drawCommands, INSTRUCT_EXAMPLE } from "./instruct-draw.ts";

const info: ChainInfo = {
  key: "art_lab_scene",
  title: "实验 · 角色配几何背景",
  version: 1,
  source_kind: "composed",
};
const size = artSizeByKey(LAB_SIZES[0]);
const row = `[${PALETTE.map((c) => c.key).join("")}.]{${size.width}}`;
const params = z.strictObject({
  size: sizeParam(LAB_SIZES),
  name: z.string().trim().min(1).max(ART_TITLE_MAX).meta({ title: "画作名称" }),
  sprite_rows: z
    .string()
    .regex(new RegExp(`^${row}(?:\\r?\\n${row}){${size.height - 1}}$`))
    .meta({
      title: "透明角色矩阵",
      description: "52 行，每行 38 个项目色板字母，句点代表透明。保持主体位置和大小。",
      "x-widget": "multiline",
    }),
  background_commands: z.string().trim().min(1).max(30_000).meta({
    title: "几何背景指令",
    description: "background 与 shapes 的 JSON。使用原格矩形、椭圆或线段，角色盖在最上层。",
    "x-widget": "multiline",
  }),
  colors: z.int().min(size.colors.min).max(size.colors.max).default(16).meta({
    title: "颜色上限",
    description: "优先保留角色颜色，为背景留出至少四色预算，预算不足会明确拒绝。",
  }),
});

export const SCENE_EXAMPLE = {
  sprite_rows: drawCommands(INSTRUCT_EXAMPLE)
    .rows.map((line, y) =>
      [...line]
        .map((c, x) => (x < 8 || x > 29 || y < 12 || y > 44 || c === "G" || c === "B" ? EMPTY_CELL : c))
        .join(""),
    )
    .join("\n"),
  background_commands: JSON.stringify({
    background: "G",
    shapes: [
      { kind: "RECT", color: "B", x1: 0, y1: 38, x2: 37, y2: 51 },
      { kind: "ELLIPSE", color: "w", x1: 27, y1: 2, x2: 34, y2: 9 },
      { kind: "RECT", color: "A", x1: 0, y1: 48, x2: 37, y2: 51 },
    ],
  }),
};

const job = defineJob({
  type: `${JOB_NAMESPACE}.${info.key}`,
  title: info.title,
  description: "透明角色矩阵配程序几何背景，保留角色格值并补描边，统一评估后落成待审核画作。无需调用模型。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  max_items: 1,
  params,
  examples: [{ title: "小熊配天空草地", params: { name: "小熊的几何场景", ...SCENE_EXAMPLE } }],
  errors: ["PIXEL_BUS_SCENE_INVALID", "PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  timeout_ms: 60_000,
  async execute(ctx, p) {
    let raw: unknown;
    try {
      raw = JSON.parse(p.background_commands);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return ctx.fail("PIXEL_BUS_SCENE_INVALID", "几何背景指令不是合法 JSON");
    }
    const drawing = Drawing.safeParse(raw);
    if (!drawing.success)
      return ctx.fail(
        "PIXEL_BUS_SCENE_INVALID",
        drawing.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("；"),
      );
    const sprite: Grid = { width: size.width, height: size.height, rows: p.sprite_rows.split(/\r?\n/) };
    const backdrop = drawCommands(drawing.data);
    const result = composeLayers(sprite, backdrop, p.colors);
    if (!result.ok) return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", result.problem);
    const detail = `角色 ${result.spriteColors.length} 色，轮廓 ${result.outline}，新增描边 ${result.ring} 格，背景预算 ${result.budget} 色`;
    return finishSingle(
      ctx,
      info,
      p,
      ctx.seed(),
      {
        grid: result.grid,
        title: p.name,
        exact: true,
        fidelity: null,
        detail,
      },
      {
        before: [
          step("角色与几何背景合成", detail, [
            {
              kind: "LIST",
              title: "可复现的分层输入",
              entries: [
                `透明角色矩阵\n${p.sprite_rows}`,
                `几何背景指令\n${p.background_commands}`,
                `背景近色复用\n${JSON.stringify(result.remapped)}`,
              ],
            },
          ]),
        ],
      },
    );
  },
});
export const labScene = { info, job };
