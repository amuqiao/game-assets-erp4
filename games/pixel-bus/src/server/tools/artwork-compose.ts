// 工具「合成画作」（ADR-0027 §8，B2-0017 §5）：把合成链路的叠放规则 `composeLayers` 包成工具——给一层角色、一层背景的
// 网格，得到合成后的网格与说明（描边色、描边环格数、角色颜色、背景预算、近色归并）。用来不花钱地试配对、试颜色上限。
// 只是一层声明，合成链路直接调函数，不调本工具。不做准入与评估：要判就把结果交给 `artwork_evaluate`。
// 入参只到正式尺寸（边长 ≤ 52），规则是逐格的线性扫描加一次颜色合并，一次调用远在 1 秒内。
import { defineTool, z } from "@erp4/sdk";
import { EMPTY_CELL } from "../../shared/core/palette.ts";
import { composeLayers, MAX_COMPOSE_COLORS, MIN_COMPOSE_COLORS } from "../art/chains/compose/index.ts";
import { Rows } from "./picture-readings.ts";

export const artworkComposeTool = defineTool({
  name: "artwork_compose",
  title: "合成画作",
  description: [
    "把角色层盖在背景上，规则同合成链路 art_compose：角色格原样保留；背景里与角色浅色格上下左右相邻的格改成描边色（角色剪影上最常见的深色，没有用黑）；角色颜色（含描边色）全部保留，背景只在看得见的格里合并到「颜色上限 − 角色色数」；与角色色色差低于同图下限的背景色改成那个角色色。",
    `背景预算不足（17×18 至少 2 色，其余至少 4 色）、两层尺寸不同时不合成，problem 写原因，其余字段为空。`,
    "输出的 rows 可以直接交给 artwork_evaluate 判准入与画面。",
  ].join("\n"),
  input: z
    .strictObject({
      sprite_rows: Rows.meta({ description: "角色层：画面大小，空格为透明" }),
      backdrop_rows: Rows.meta({ description: "背景：与角色层同尺寸，铺满（不能有空格）" }),
      colors: z
        .int()
        .min(MIN_COMPOSE_COLORS)
        .max(MAX_COMPOSE_COLORS)
        .meta({ description: "合成后的颜色上限（38×52 是 19）" }),
    })
    .superRefine((input, issue) => {
      if (input.backdrop_rows.some((row) => row.includes(EMPTY_CELL)))
        issue.addIssue({ code: "custom", path: ["backdrop_rows"], message: "背景须铺满，不能有空格" });
    }),
  output: z.strictObject({
    rows: z.array(z.string()).nullable(),
    problem: z.string().nullable(),
    outline: z.string().nullable().meta({ description: "描边色的调色板键" }),
    ring: z.int().nullable().meta({ description: "描边环的格数" }),
    sprite_colors: z.array(z.string()).nullable(),
    budget: z.int().nullable().meta({ description: "背景分到的颜色数" }),
    remapped: z
      .array(z.strictObject({ from: z.string(), to: z.string() }))
      .nullable()
      .meta({ description: "改成角色色的背景色" }),
  }),
  run: ({ sprite_rows, backdrop_rows, colors }) => {
    const grid = (rows: string[]) => ({ width: rows[0]?.length ?? 0, height: rows.length, rows });
    const r = composeLayers(grid(sprite_rows), grid(backdrop_rows), colors);
    if (!r.ok)
      return {
        rows: null,
        problem: r.problem,
        outline: null,
        ring: null,
        sprite_colors: null,
        budget: null,
        remapped: null,
      };
    return {
      rows: [...r.grid.rows],
      problem: null,
      outline: r.outline,
      ring: r.ring,
      sprite_colors: [...r.spriteColors],
      budget: r.budget,
      remapped: Object.entries(r.remapped).map(([from, to]) => ({ from, to })),
    };
  },
  examples: [
    {
      sprite_rows: ["......", "..jj..", "..jj..", "......"],
      backdrop_rows: ["tttttt", "tttttt", "uuuuuu", "uuuuuu"],
      colors: 19,
    },
  ],
});
