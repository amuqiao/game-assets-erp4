// 工具「评估画作」（ADR-0027 §8，B2-0006 §9）：评估器 `evaluate` 的对外入口——按预设尺寸给一张网格做准入、画面模型
// 判定与结构读数，所有出画链路的候选都用同一把尺子。只是一层声明，管线直接调函数，不调本工具。
// 网格须等于预设尺寸（`picture_readings` 收任意网格；本工具要判准入与画面区间，所以要尺寸）。
import { defineTool, z } from "@erp4/sdk";
import { SIZE_KEYS, type SizeKey } from "../../shared/sizes.ts";
import { evaluate } from "../art/evaluate.ts";
import { PICTURE_KEYS, pictureModelRef } from "../art/picture/index.ts";
import { artSizeByKey, withTransparent } from "../art/sizes.ts";
import { Rows } from "./picture-readings.ts";

const Input = z
  .strictObject({
    rows: Rows,
    size: z.enum(SIZE_KEYS as [SizeKey, ...SizeKey[]]).meta({ description: "预设尺寸键" }),
    transparent: z.boolean().optional().meta({ description: "透明留空（允许空格）；不填按预设：17×18 开、其余关" }),
    fidelity: z
      .number()
      .min(0)
      .max(1)
      .nullable()
      .default(null)
      .meta({ description: "保真分（像素一致率）；没有原图可比时为 null（缺项，不进损失）" }),
  })
  .superRefine((input, issue) => {
    const size = artSizeByKey(input.size);
    const width = input.rows[0]?.length ?? 0;
    if (input.rows.length !== size.height || width !== size.width)
      issue.addIssue({
        code: "custom",
        path: ["rows"],
        message: `网格 ${width}×${input.rows.length}，预设 ${input.size} 是 ${size.width}×${size.height}`,
      });
  });

export const artworkEvaluateTool = defineTool({
  name: "artwork_evaluate",
  title: "评估画作",
  description: [
    "所有出画链路共用的评估器：给一张预设尺寸的珠子网格，返回准入是否通过（及没过的条目）、画面模型的读数、损失与是否命中，以及结构读数。纯计算、确定。",
    "admitted / problems：准入（尺寸、颜色数区间、空格、能出珠）。",
    "picture：画面模型（picture_model/key@版本）在该尺寸上的损失 loss（各项越界量 ÷ 尺度之和，0 即命中）、hit，与全部读数 values（fidelity 缺项时为 null，不进损失）。",
    "structure：region_cv（区域面积变异系数）、max_gate_share（单锁最大门控占比：一种颜色单独当锁门控的珠子占比，取最大）、lock_depth（锁钥嵌套深度：一颗珠子被几种颜色各自单独门控，取最大）、color_entropy（颜色分布熵）、outline_coverage（描边覆盖率）。只记录。",
  ].join("\n"),
  input: Input,
  output: z.strictObject({
    admitted: z.boolean(),
    problems: z.array(z.string()),
    picture: z.strictObject({
      model: z.string(),
      loss: z.number(),
      hit: z.boolean(),
      values: z.record(z.enum(PICTURE_KEYS), z.number().nullable()),
    }),
    structure: z.strictObject({
      region_cv: z.number(),
      max_gate_share: z.number(),
      lock_depth: z.int(),
      color_entropy: z.number(),
      outline_coverage: z.number(),
    }),
  }),
  run: ({ rows, size, transparent, fidelity }) => {
    const preset = withTransparent(artSizeByKey(size), transparent);
    const e = evaluate({ width: preset.width, height: preset.height, rows }, preset, fidelity);
    return {
      admitted: e.problems.length === 0,
      problems: [...e.problems],
      picture: {
        model: pictureModelRef(e.picture.resolved.model),
        loss: e.picture.loss,
        hit: e.picture.hit,
        values: { ...e.picture.values },
      },
      structure: {
        region_cv: e.structure.regionCv,
        max_gate_share: e.structure.maxGateShare,
        lock_depth: e.structure.lockDepth,
        color_entropy: e.structure.colorEntropy,
        outline_coverage: e.structure.outlineCoverage,
      },
    };
  },
  examples: [
    {
      rows: Array.from({ length: 18 }, (_, y) => (y < 9 ? ".jjjjjjjooooooo.." : ".uuuuqqqqquuuuu..")),
      size: "s17x18",
    },
  ],
});
