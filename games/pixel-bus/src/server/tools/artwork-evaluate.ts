// 工具「评估画作」（ADR-0027 §8，B2-0006 §9）：评估器 `evaluate` 的对外入口——按预设尺寸给一张网格做准入、画面模型
// 判定与结构读数，所有出画链路的候选都用同一把尺子。只是一层声明，管线直接调函数，不调本工具。
// 网格须等于预设尺寸（`picture_readings` 收任意网格；本工具要判准入与画面区间，所以要尺寸）。
import { defineTool, z } from "@erp4/sdk";
import { artSizeByKey, withTransparent } from "../../shared/artwork/sizes.ts";
import { textureOf } from "../../shared/artwork/texture.ts";
import { SIZE_KEYS, type SizeKey } from "../../shared/sizes.ts";
import { evaluate } from "../art/evaluate.ts";
import { PICTURE_KEYS, pictureModelRef } from "../art/picture/index.ts";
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
    "picture：画面模型（picture_model/key@版本）在该尺寸上的损失 loss（各项越界量 ÷ 尺度之和，0 即命中）、hit，与全部读数 values（fidelity 缺项时为 null，不进损失）；intervals 是进损失各项的生效区间，gaps 是各项越界量 ÷ 尺度（0 即在区间内，缺项不列）。",
    "structure：region_cv（区域面积变异系数）、max_gate_share（单锁最大门控占比：一种颜色单独当锁门控的珠子占比，取最大）、lock_depth（锁钥嵌套深度：一颗珠子被几种颜色各自单独门控，取最大）、color_entropy（颜色分布熵）、outline_coverage（描边覆盖率）、colorfulness（色彩度，Hasler–Süsstrunk）、edge_density（边缘密度：相邻异色珠对占比）。只记录。",
    "reference：与竞品 38×52 合并分布的距离，越小越像竞品——pattern_kl（2×2 局部模式 KL 散度）、area_w1（区域面积分布的 Wasserstein 距离）。只记录。",
    "输入是网格；PNG 先用 artwork_decode 读成网格。",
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
      intervals: z.partialRecord(z.enum(PICTURE_KEYS), z.tuple([z.number(), z.number()])),
      gaps: z.partialRecord(z.enum(PICTURE_KEYS), z.number()),
    }),
    structure: z.strictObject({
      region_cv: z.number(),
      max_gate_share: z.number(),
      lock_depth: z.int(),
      color_entropy: z.number(),
      outline_coverage: z.number(),
      colorfulness: z.number(),
      edge_density: z.number(),
    }),
    reference: z.strictObject({ pattern_kl: z.number(), area_w1: z.number() }),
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
        intervals: Object.fromEntries(
          e.picture.resolved.model.keys.map((k) => [k, [...(e.picture.resolved.intervals[k] ?? [])]]),
        ),
        gaps: { ...e.picture.gaps },
      },
      structure: {
        region_cv: e.structure.regionCv,
        max_gate_share: e.structure.maxGateShare,
        lock_depth: e.structure.lockDepth,
        color_entropy: e.structure.colorEntropy,
        outline_coverage: e.structure.outlineCoverage,
        colorfulness: e.structure.colorfulness,
        edge_density: textureOf({ width: preset.width, height: preset.height, rows }).edgeDensity,
      },
      reference: { pattern_kl: e.reference.patternKl, area_w1: e.reference.areaW1 },
    };
  },
  examples: [
    {
      rows: Array.from({ length: 18 }, (_, y) => (y < 9 ? ".jjjjjjjooooooo.." : ".uuuuqqqqquuuuu..")),
      size: "s17x18",
    },
  ],
});
