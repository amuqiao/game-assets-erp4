import { defineTool, z } from "@erp4/sdk";
import { PICTURE_MIN_DELTA_E } from "../../shared/limits.ts";
import { SIZE_PRESETS } from "../../shared/sizes.ts";
import { artworkPng } from "../art/artwork-file.ts";
import { crop, frame, imageParam, readImage, suggest } from "../art/chains/process/crop.ts";
import type { Grid } from "../art/image.ts";
import { pairReadings } from "../art/merge.ts";
import { regionStats } from "../art/texture.ts";

// 仅用户正在看的成图需要读数。九点候选、实际 Job 都不额外重复量测。
export function readings(grid: Grid) {
  const pairs = pairReadings(grid).sort((a, b) => a.deltaE - b.deltaE);
  const cells: number[] = [];
  return {
    ...regionStats(grid, (index) => cells.push(index)),
    single_cells: cells,
    threshold: PICTURE_MIN_DELTA_E,
    pairs: pairs
      .filter((p, i) => i === 0 || p.deltaE < PICTURE_MIN_DELTA_E)
      .map(({ pair, deltaE }) => ({ a: pair[0], b: pair[1], delta_e: deltaE })),
  };
}
const rows = z.array(z.string());
const example = SIZE_PRESETS[0];
export const cropTool = defineTool({
  name: "art_crop_candidates",
  title: "拼豆取景预览",
  description:
    "原图 PNG（image 为 Base64），size 为目标画幅，x、y 从左上角零起。默认原格原色。map 允许中心采样与色卡映射，scale 为整数像素边长，merge 允许合色。edits 按成图零起点 x、y、color 修整，修整后不可再请求候选。suggest 从九个位置中优先返回准入且边缘跳变较少的三个，候选不代表审核。用选定坐标重新预览后提交 art_process。",
  input: z
    .strictObject({ ...frame, image: imageParam, suggest: z.boolean().default(false) })
    .refine((p) => !p.suggest || !p.edits, "请在未修整的原图上选取候选"),
  output: z.strictObject({
    rows,
    analysis: z
      .strictObject({
        beads: z.int(),
        regions: z.int(),
        largest: z.int(),
        singles: z.int(),
        single_cells: z.array(z.int()),
        threshold: z.number(),
        pairs: z.array(z.strictObject({ a: z.string(), b: z.string(), delta_e: z.number() })),
      })
      .nullable(),
    colors: z.int(),
    empty: z.int(),
    problems: z.array(z.string()),
    merges: z.array(z.string()),
    checks: z.array(z.strictObject({ title: z.string(), actual: z.string(), expected: z.string(), ok: z.boolean() })),
    candidates: z.array(
      z.strictObject({ x: z.int(), y: z.int(), colors: z.int(), admitted: z.boolean(), cuts: z.int(), rows }),
    ),
  }),
  run(p) {
    const image = readImage(Buffer.from(p.image, "base64"));
    const preview = typeof image === "string" ? image : crop(image, p);
    return {
      ...(typeof preview === "string"
        ? { rows: [], colors: 0, empty: 0, problems: [preview], merges: [], checks: [] }
        : preview),
      analysis:
        typeof preview === "string"
          ? null
          : readings({ rows: preview.rows, width: preview.rows[0]?.length ?? 0, height: preview.rows.length }),
      candidates: p.suggest && typeof image !== "string" ? suggest(image, p) : [],
    };
  },
  examples: [
    {
      size: example.key,
      x: 0,
      y: 0,
      image: Buffer.from(
        artworkPng({
          width: example.width,
          height: example.height,
          rows: Array(example.height).fill(`a${"f".repeat(example.width - 1)}`),
        }),
      ).toString("base64"),
    },
  ],
});
