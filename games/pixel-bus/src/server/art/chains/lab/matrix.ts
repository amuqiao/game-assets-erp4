// 原格实验直接消费颜色矩阵，沿用统一评估、报告与人工审核。输入格值在落件过程中保持不变。
import { defineJob, type GameContext, z } from "@erp4/sdk";
import { PALETTE } from "../../../../shared/core/palette.ts";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { artSizeByKey, LAB_SIZES } from "../../sizes.ts";
import { CHIBI_DEFAULT, generateChibi } from "../chibi/generate.ts";
import { type ChainInfo, finishSingle, sizeParam } from "../kit.ts";

export const MATRIX: ChainInfo = {
  key: "art_lab_matrix",
  title: "实验 · 原格拼豆",
  version: 1,
  source_kind: "imported",
};
const size = artSizeByKey(LAB_SIZES[0]);
const row = `[${PALETTE.map((color) => color.key).join("")}]{${size.width}}`;
const params = z.strictObject({
  size: sizeParam(LAB_SIZES),
  name: z.string().trim().min(1).max(ART_TITLE_MAX).meta({ title: "画作名称" }),
  rows: z
    .string()
    .regex(
      new RegExp(`^${row}(?:\\r?\\n${row}){${size.height - 1}}$`),
      "请逐行填写 52 行，每行 38 个项目色板字母，不允许空格或透明格",
    )
    .meta({
      "x-widget": "multiline",
      title: "原格颜色矩阵",
      description: `${size.height} 行，每行 ${size.width} 个项目色板字母。原格直接评估，不缩放、不合色。`,
    }),
});
type Params = z.output<typeof params>;
// 免费的确定性输入示例。运行 Job 时只读取实际传入矩阵，不再生成或修改图案。
const example = generateChibi(
  size.width,
  size.height,
  {
    ...CHIBI_DEFAULT,
    sparkle: 0,
    subject_spots: 0,
    subject_sparkle: 0,
    bg_decor: 0.4,
    bg_lines: 0.1,
    bg_bands: 4,
  },
  7n,
);
export const artLabMatrix = defineJob({
  type: `${JOB_NAMESPACE}.${MATRIX.key}`,
  title: MATRIX.title,
  description: "提交 38×52 原格颜色矩阵，统一评估后生成待审核画作。适合比较外部实验与原生矩阵绘图。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  max_items: 1,
  params,
  examples: [
    { title: example.title, params: { size: size.key, name: example.title, rows: example.grid.rows.join("\n") } },
  ],
  errors: ["PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  timeout_ms: 60_000,
  execute: async (ctx: GameContext<Params>, p: Params) =>
    finishSingle(ctx, MATRIX, p, ctx.seed(), {
      exact: true,
      title: p.name,
      grid: { width: size.width, height: size.height, rows: p.rows.split(/\r?\n/) },
      fidelity: null,
      detail: `${size.title} 原格颜色矩阵，共 ${size.width * size.height} 格。`,
    }),
});
