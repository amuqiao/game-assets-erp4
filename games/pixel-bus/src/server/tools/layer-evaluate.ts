// 工具「评估角色层与背景」（ADR-0027 §8，B2-0017 §3、§4）：角色件、背景件落件前用的那套判定——角色看孤立像素率、描边占比、
// 保真分（主体占比只记录），背景看硬边占比、孤立像素率、保真分（平均区域面积只记录）。与 `artwork_compose`、
// `artwork_evaluate` 配成一套：评估两层 → 合成 → 评估画作，都不建件。只是一层声明，链路直接调 `assessSprite` /
// `assessBackdrop`，不调本工具。
import { defineTool, z } from "@erp4/sdk";
import { EMPTY_CELL } from "../../shared/core/palette.ts";
import { assessBackdrop, BACKDROP_MODEL } from "../art/backdrop.ts";
import { ART_CRAFT_SIZES, ART_SIZES } from "../art/sizes.ts";
import { assessSprite, coverageOf, SPRITE_MODEL } from "../art/sprite.ts";
import { Rows } from "./picture-readings.ts";

/** 区间表（只读元组）转成出参的普通数组。 */
const intervalsOf = (intervals: Readonly<Record<string, readonly [number, number]>>) =>
  Object.fromEntries(Object.entries(intervals).map(([k, [lo, hi]]) => [k, [lo, hi] as [number, number]]));

// 角色层与背景只有这些预设尺寸（同两条链路）。
const LAYER_SIZES = ART_CRAFT_SIZES.sprite_openai;

/** 示例：38×52 的一个黑描边红方块角色层，与上下两色的背景。 */
const example = (cell: (x: number, y: number) => string) =>
  Array.from({ length: 52 }, (_, y) => Array.from({ length: 38 }, (_, x) => cell(x, y)).join(""));
const EXAMPLE_SPRITE = example((x, y) =>
  x < 10 || x > 27 || y < 14 || y > 39 ? EMPTY_CELL : x === 10 || x === 27 || y === 14 || y === 39 ? "a" : "j",
);
const EXAMPLE_BACKDROP = example((_, y) => (y < 26 ? "t" : "u"));

export const layerEvaluateTool = defineTool({
  name: "layer_evaluate",
  title: "评估角色层与背景",
  description: [
    "给一张预设尺寸的角色层（空格透明）或背景（铺满）网格，返回该素材的评估：读数 values、进判定各项的区间 intervals 与越界量 gaps（越界量 ÷ 尺度，0 即在区间内）、损失 loss 与是否合格 hit。与落件时的判定相同，纯计算、确定。",
    `角色（模型 ${SPRITE_MODEL.key}@${SPRITE_MODEL.version}）判 noise（孤立像素率）、outline（描边占比：剪影格里深色格的比例，画边不算剪影）、fidelity；coverage（主体占画面比例）只记录。`,
    `背景（模型 ${BACKDROP_MODEL.key}@${BACKDROP_MODEL.version}）判 hard_edges（硬边占比）、noise、fidelity；mean_region（平均区域面积）只记录。`,
    "fidelity 是还原的保真分（像素一致率），从链路报告或件属性取；须显式给出。",
    "合成用 artwork_compose，合成后的画作用 artwork_evaluate 判。",
  ].join("\n"),
  input: z
    .strictObject({
      kind: z.enum(["sprite", "backdrop"]).meta({ description: "sprite 角色层 / backdrop 背景" }),
      size: z.enum(LAYER_SIZES).meta({ description: "预设尺寸键" }),
      rows: Rows,
      fidelity: z.number().min(0).max(1).meta({ description: "还原的保真分" }),
    })
    .superRefine((input, issue) => {
      const size = ART_SIZES.find((s) => s.key === input.size);
      const width = input.rows[0]?.length ?? 0;
      if (size !== undefined && (input.rows.length !== size.height || width !== size.width))
        issue.addIssue({
          code: "custom",
          path: ["rows"],
          message: `网格 ${width}×${input.rows.length}，预设 ${input.size} 是 ${size.width}×${size.height}`,
        });
      if (input.kind === "backdrop" && input.rows.some((row) => row.includes(EMPTY_CELL)))
        issue.addIssue({ code: "custom", path: ["rows"], message: "背景须铺满，不能有空格" });
    }),
  output: z.strictObject({
    model: z.string(),
    hit: z.boolean(),
    loss: z.number(),
    values: z.record(z.string(), z.number()),
    intervals: z.record(z.string(), z.tuple([z.number(), z.number()])),
    gaps: z.record(z.string(), z.number()),
  }),
  run: ({ kind, rows, fidelity }) => {
    const grid = { width: rows[0]?.length ?? 0, height: rows.length, rows };
    if (kind === "sprite") {
      const a = assessSprite(grid, fidelity);
      return {
        model: `${SPRITE_MODEL.key}@${SPRITE_MODEL.version}`,
        hit: a.hit,
        loss: a.loss,
        values: { ...a.values, coverage: coverageOf(grid) },
        intervals: intervalsOf(SPRITE_MODEL.intervals),
        gaps: { ...a.gaps },
      };
    }
    const a = assessBackdrop(grid, fidelity);
    // 只记录的读数（平均区域面积）不列 gap。
    const { mean_region: _recorded, ...gaps } = a.gaps;
    return {
      model: `${BACKDROP_MODEL.key}@${BACKDROP_MODEL.version}`,
      hit: a.hit,
      loss: a.loss,
      values: { ...a.values },
      intervals: intervalsOf(BACKDROP_MODEL.intervals),
      gaps,
    };
  },
  examples: [
    { kind: "sprite", size: "s38x52", rows: EXAMPLE_SPRITE, fidelity: 0.9 },
    { kind: "backdrop", size: "s38x52", rows: EXAMPLE_BACKDROP, fidelity: 0.9 },
  ],
});
