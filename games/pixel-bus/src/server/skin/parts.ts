// 零件套生成（ADR-0042 §4、§6，M11 阶段 2a+）：一套零件（如一辆车的车身、左门、右门）在一张图里按网格一起画，画风与
// 比例才一致；切开后每个零件按自己的交付尺寸规整成单帧皮肤图，各是一件（一槽一件），靠属性 `assembly` 与同一个产出
// Job 关联。可选键色模式拆成三层；锚点按各零件的内容框给，换算成帧坐标写入。

import { choice, defineJob, itemRef, type ReportBlock, z } from "@erp4/sdk";
import {
  cellBox,
  cropImage,
  encodePng,
  GRID_STRIP_PROCESS,
  type GridLayout,
  gridLayout,
  gridToStrip,
  pickGrid,
  RESIZE_PROCESS,
  readGrid,
} from "@erp4/sdk/png";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { IMAGES_GENERATE } from "../art/jobs.ts";
import { conclusionTable, step } from "../art/report-parts.ts";
import { styledPrompt } from "../style/content.ts";
import { referencePlan } from "../style/specified.ts";
import { skinClassificationOf, skinClassificationParams } from "./classification.ts";
import { FRAME_SIDE_MAX, SLOT_NAME } from "./content.ts";
import {
  boxText,
  buyGrid,
  CANVASES,
  conclusionRows,
  FitAnchorParam,
  failOnEmpty,
  generateStep,
  layeredRow,
  processText,
  readStyle,
  report,
  STRIP_PADDING,
} from "./index.ts";
import {
  AnchorsParam,
  anchorNames,
  anchorProblems,
  anchorsStep,
  frameAnchors,
  KeyParam,
  keyPrompt,
  layerStrip,
  splitStep,
} from "./layered.ts";
import { imageTarget } from "./target.ts";

/** 一套最多几个零件（一张图 3 × 2 以内，每格还够大）。 */
export const PARTS_MAX = 6;

const side = (title: string) => z.int().min(8).max(FRAME_SIDE_MAX).meta({ title, description: "交付尺寸（像素）" });

const Part = z.strictObject({
  ...skinClassificationParams,
  target_slot: imageTarget("skin_image", 1).meta({
    title: "目标槽",
    description: "游戏的槽 id，如 bus.hood、bus.doorL",
  }),
  prompt: z.string().min(1).max(300).meta({ title: "零件", description: "这一格画什么（英文更稳）" }),
  frame_width: side("宽"),
  frame_height: side("高"),
  anchors: AnchorsParam.optional(),
  fit_anchor: FitAnchorParam,
});

export const SkinPartsGenerateParams = z
  .strictObject({
    assembly: z.string().regex(SLOT_NAME).meta({ title: "零件套", description: "套名（如 bus），写进每件的属性" }),
    prompt: z.string().min(1).max(1000).meta({ title: "整体", description: "这套零件拼起来是什么（英文更稳）" }),
    style: itemRef("style").meta({ title: "画风", description: "带着画风的参考图生图，前缀与禁止事项并入提示词" }),
    parts: z.array(Part).min(1).max(PARTS_MAX).meta({ title: "零件", description: "按顺序一格一个" }),
    key: KeyParam.optional().meta({ ...KeyParam.meta(), "x-parameter-role": "TUNING" }),
    alpha: z.boolean().default(true).meta({ title: "透明底" }),
    quality: choice({ low: "低（最便宜）", medium: "中", high: "高" }).default("medium").meta({ title: "生图质量" }),
  })
  .superRefine((p, issue) => {
    const slots = p.parts.map((part) => part.target_slot);
    if (new Set(slots).size !== slots.length)
      issue.addIssue({ code: "custom", path: ["parts"], message: "目标槽有重复" });
    p.parts.forEach((part, i) => {
      for (const message of anchorProblems(part.anchors))
        issue.addIssue({ code: "custom", path: ["parts", i, "anchors"], message });
    });
  });
type PartsParams = z.output<typeof SkinPartsGenerateParams>;

/** 网格按第一个零件（通常是主体）的宽高比挑。 */
const layoutOf = (p: PartsParams): GridLayout =>
  pickGrid(p.parts.length, (p.parts[0]?.frame_width ?? 1) / (p.parts[0]?.frame_height ?? 1), CANVASES);

/** 零件表提示词：网格、每格一个独立零件、同一比例与视角，再逐格列出。 */
export function partsPrompt(p: PartsParams, layout: GridLayout): string {
  const cells = layout.columns * layout.rows;
  return [
    `A parts sheet of ${p.parts.length} separate parts that assemble into: ${p.prompt}`,
    `Layout: a grid of ${layout.columns} columns × ${layout.rows} rows of equal cells filling the whole image; parts go left to right, then top to bottom.`,
    ...(cells > p.parts.length ? [`Leave the last ${cells - p.parts.length} cell(s) completely empty.`] : []),
    "Each cell holds exactly one complete part, centred and not touching the cell edges; all parts at the same scale and viewpoint so they fit together. No grid lines, borders, labels or numbers.",
    ...(p.alpha ? ["Fully transparent background, no ground shadow."] : []),
    ...p.parts.map((part, i) => `Cell ${i + 1}: ${part.prompt}`),
    ...(p.key === undefined ? [] : [keyPrompt(p.key)]),
  ].join("\n");
}

export const skinPartsGenerate = defineJob({
  type: `${JOB_NAMESPACE}.skin_parts_generate`,
  title: "AI 零件套生成",
  description: "一次生成同画风的车身、车门等成套零件，切开后分别保存为游戏美术图。",
  kind: "PRODUCTION",
  product: "skin_image",
  max_items: PARTS_MAX,
  execution: "ORCHESTRATED",
  inputs: ["style"],
  child_types: [IMAGES_GENERATE],
  paid: true,
  errors: ["PIXEL_BUS_NO_CANDIDATE", "PIXEL_BUS_GRID_UNMET", "PIXEL_BUS_PROMPT_TOO_LONG"],
  params: SkinPartsGenerateParams,
  timeout_ms: 600_000,
  async run(ctx, params) {
    const styled = await readStyle(ctx);
    const layout = layoutOf(params);
    const prompt = styledPrompt(styled.content, partsPrompt(params, layout));
    const bought = await buyGrid(ctx, prompt, layout, params, referencePlan([], styled.references));
    const cells = readGrid(bought.image, layout);
    failOnEmpty(ctx, cells, params.parts.length, layout);
    const generated = generateStep(prompt, bought, styled, layout, params.quality);
    const items = params.parts.map((part, i) => {
      const cell = cropImage(bought.image, cellBox(layout, i));
      const fitted = gridToStrip(cell, gridLayout(1, 1, { width: cell.width, height: cell.height }), {
        frames: 1,
        frame_width: part.frame_width,
        frame_height: part.frame_height,
        alpha: params.alpha,
        padding: STRIP_PADDING,
        anchor: part.fit_anchor,
      });
      const { strip } = fitted;
      const layered = params.key === undefined ? null : layerStrip(strip, params.key);
      const anchors =
        part.anchors === undefined ? null : frameAnchors(strip, part.frame_width, part.frame_height, part.anchors);
      const shape = { ...part, frames: 1, alpha: params.alpha };
      const blocks: ReportBlock[] = [
        conclusionTable([
          ...conclusionRows(shape, strip, layout, [cells[i] ?? { index: i, content: null, touches_edge: false }]),
          ...(layered === null ? [] : [layeredRow(layered.layers, layered.readings.key_share)]),
        ]),
        generated,
        step(
          "切格与规整",
          `第 ${i + 1} 格（${part.target_slot}）按 ${part.frame_width} × ${part.frame_height} 规整，缩放 ${fitted.scale.toFixed(3)}`,
          [
            {
              kind: "TABLE",
              title: "本套零件",
              columns: [
                { key: "cell", label: "格" },
                { key: "slot", label: "目标槽" },
                { key: "box", label: "内容框" },
                { key: "edge", label: "触边" },
              ],
              rows: params.parts.map((other, j) => ({
                cell: j + 1,
                slot: j === i ? `${other.target_slot}（本件）` : other.target_slot,
                box: cells[j] === undefined ? "—" : boxText(cells[j]),
                edge: cells[j]?.touches_edge ? "是（可能跨格或被切）" : "否",
              })),
            },
            { kind: "LIST", title: "工序", entries: [processText(GRID_STRIP_PROCESS), processText(RESIZE_PROCESS)] },
          ],
        ),
        ...(layered === null || params.key === undefined ? [] : [splitStep(params.key, layered.readings)]),
        ...(anchors === null || part.anchors === undefined ? [] : [anchorsStep(part.anchors, anchors)]),
      ];
      return {
        attributes: {
          target_slot: part.target_slot,
          ...skinClassificationOf(part),
          frames: 1,
          frame_width: part.frame_width,
          assembly: params.assembly,
          ...(layered === null ? {} : { layers: [...layered.layers] }),
          ...(anchors === null ? {} : { anchors, anchor_names: anchorNames(anchors) }),
        },
        content: { bytes: encodePng(layered?.image ?? strip), media_type: "image/png" },
        report: report(blocks),
      };
    });
    return { items };
  },
});
