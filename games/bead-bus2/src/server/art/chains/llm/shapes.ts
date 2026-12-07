// 像素画链路「模型画矢量」（B2-0016 §7）：文本模型按题材输出一份图元清单（椭圆、圆角矩形、多边形、线段，带填充色键、
// 是否描边、图层），外加背景花纹的种类与参数；程序严格校验后用确定的栅格化器（`raster.ts`，格心采样）按图层画进网格，
// 再合成背景、明暗与描边（`compose.ts`）。模型管「画什么、部件在哪」，程序管像素规则。付费（文本模型），画法确定。
import { choice, defineJob, z } from "@erp4/sdk";
import type { ArtSize } from "../../sizes.ts";
import { type ChainInfo, chainParams } from "../kit.ts";
import { renderBackground } from "./background.ts";
import { compose, type Part } from "./compose.ts";
import { drawOrder, ownerMap, type Shape } from "./raster.ts";
import {
  BACKGROUND_HELP,
  BackgroundOut,
  issuesOf,
  jsonSchemaOf,
  PaletteKey,
  paletteText,
  titleProblem,
} from "./request.ts";
import { type Drawn, runTextChain, type TextChainParams, type TextChainSpec, textChainShape } from "./text-chain.ts";

export const LLM_SHAPES: ChainInfo = {
  key: "art_llm_shapes",
  title: "模型画矢量",
  version: 1,
  source_kind: "generated",
};

/** 图元个数上限：够画一个有五官、花纹的主体，又不至于让输出过长。 */
export const MAX_SHAPES = 60;
const MAX_POINTS = 16;

const Num = z.number();
const Painted = {
  fill: PaletteKey,
  outline: z.boolean(),
  layer: z.int().min(0).max(99),
};
const ShapeOut = z.union([
  z.strictObject({ type: z.literal("ellipse"), cx: Num, cy: Num, rx: Num, ry: Num, ...Painted }),
  z.strictObject({ type: z.literal("rect"), x: Num, y: Num, w: Num, h: Num, radius: Num, ...Painted }),
  z.strictObject({
    type: z.literal("polygon"),
    points: z
      .array(z.strictObject({ x: Num, y: Num }))
      .min(3)
      .max(MAX_POINTS),
    ...Painted,
  }),
  z.strictObject({ type: z.literal("line"), x1: Num, y1: Num, x2: Num, y2: Num, width: Num, ...Painted }),
]);

/** 模型的输出：先写构图打算（只进报告，程序不读），再写名称、背景与图元。 */
export const ShapesOut = z.strictObject({
  plan: z.string(),
  title: z.string(),
  background: BackgroundOut,
  shapes: z.array(ShapeOut).min(1).max(MAX_SHAPES),
});
export type ShapesPlan = z.output<typeof ShapesOut>;

/** 手写的小样例（不是竞品数据）：38×52 上一只红苹果，示意坐标系、图层与描边。 */
const EXAMPLE: ShapesPlan = {
  plan: "apple body 26x24 centered low; stem and leaf on top; two eyes and a smile",
  title: "红苹果",
  background: {
    ground: "stripes",
    ground_colors: ["G", "L"],
    ground_scale: 4,
    scatter: "dots",
    scatter_colors: ["f", "x"],
    scatter_spacing: 4,
  },
  shapes: [
    { type: "ellipse", cx: 19, cy: 30, rx: 13, ry: 12, fill: "l", outline: true, layer: 1 },
    { type: "rect", x: 18, y: 12, w: 2, h: 7, radius: 1, fill: "s", outline: true, layer: 0 },
    {
      type: "polygon",
      points: [
        { x: 20, y: 15 },
        { x: 27, y: 11 },
        { x: 25, y: 17 },
      ],
      fill: "B",
      outline: true,
      layer: 0,
    },
    { type: "ellipse", cx: 14.5, cy: 29, rx: 1.2, ry: 1.6, fill: "a", outline: false, layer: 2 },
    { type: "ellipse", cx: 23.5, cy: 29, rx: 1.2, ry: 1.6, fill: "a", outline: false, layer: 2 },
    { type: "line", x1: 17, y1: 34, x2: 21, y2: 34, width: 1, fill: "a", outline: false, layer: 2 },
  ],
};

export function shapesSystemPrompt(size: ArtSize): string {
  const { width: w, height: h } = size;
  return [
    `You design a cute, chunky pixel-art picture for a ${w}x${h} bead grid by listing vector shapes; a program rasterizes them.`,
    `Coordinates: x from 0 (left) to ${w} (right), y from 0 (top) to ${h} (bottom), in grid cells. Cell (i, j) covers [i, i+1) x [j, j+1) and is painted when its center (i+0.5, j+0.5) is inside a shape.`,
    "Shapes (all need fill, outline, layer):",
    "- ellipse: cx, cy, rx, ry (radii in cells).",
    "- rect: x, y, w, h, radius (corner radius; 0 = sharp).",
    "- polygon: points (3-16 vertices, any order around the outline).",
    "- line: x1, y1, x2, y2, width (round caps).",
    "fill is a palette key. Lower layers are drawn first; higher layers cover them; same layer keeps list order.",
    "outline: true draws a dark line around that shape where it overlaps lower shapes (use it for head, body, limbs, big patches; false for eyes, mouth and tiny details). The program ALWAYS adds a dark outline around the whole subject and adds its own shading and highlights, so never draw outlines, shadows or highlights as separate shapes.",
    `Composition: ONE cute subject, very large, centered, covering about 60-70% of the canvas, with a cartoon face if it is a creature or food (eyes about 2x3 cells, a small mouth). Use 4-8 saturated colors for the subject. Every part at least 2 cells wide, except eyes and mouth.`,
    BACKGROUND_HELP,
    `Palette (key hex name):\n${paletteText()}`,
    `Example output for "a cute apple" on 38x52:\n${JSON.stringify(EXAMPLE)}`,
  ].join("\n");
}

export const shapesRequest = (subject: string, size: ArtSize, params: TextChainParams) => ({
  messages: [
    { role: "system" as const, content: shapesSystemPrompt(size) },
    { role: "user" as const, content: JSON.stringify({ subject, grid: `${size.width}x${size.height}` }) },
  ],
  output: { kind: "JSON" as const, name: "bead_shapes", schema: jsonSchemaOf(ShapesOut) },
  max_output_tokens: 12_000,
  reasoning_effort: params.reasoning,
});

/** 数值的合理范围：坐标在画布外一个画布宽高以内、尺寸为正且不超过画布。 */
function shapeProblems(shape: z.output<typeof ShapeOut>, index: number, size: ArtSize): string[] {
  const { width: w, height: h } = size;
  const span = Math.max(w, h);
  const out: string[] = [];
  const at = `图元 ${index + 1}（${shape.type}）`;
  const coords: number[] =
    shape.type === "ellipse"
      ? [shape.cx, shape.cy]
      : shape.type === "rect"
        ? [shape.x, shape.y]
        : shape.type === "line"
          ? [shape.x1, shape.y1, shape.x2, shape.y2]
          : shape.points.flatMap((p) => [p.x, p.y]);
  if (coords.some((v) => !Number.isFinite(v) || v < -span || v > 2 * span)) out.push(`${at} 坐标超出画布太远`);
  const sizes: number[] =
    shape.type === "ellipse"
      ? [shape.rx, shape.ry]
      : shape.type === "rect"
        ? [shape.w, shape.h]
        : shape.type === "line"
          ? [shape.width]
          : [];
  if (sizes.some((v) => !(v > 0) || v > span)) out.push(`${at} 尺寸须为正且不超过 ${span} 格`);
  if (shape.type === "rect" && !(shape.radius >= 0)) out.push(`${at} 圆角须 ≥ 0`);
  return out;
}

/** 严格校验图元清单：结构、名称、每个图元的数值范围；不合格逐条给原因。 */
export function checkShapes(
  output: unknown,
  size: ArtSize,
): { readonly ok: true; readonly plan: ShapesPlan } | { readonly ok: false; readonly reasons: string[] } {
  const parsed = ShapesOut.safeParse(output);
  if (!parsed.success) return { ok: false, reasons: issuesOf(parsed.error) };
  const reasons = [
    ...[titleProblem(parsed.data.title)].filter((r): r is string => r !== null),
    ...parsed.data.shapes.flatMap((s, i) => shapeProblems(s, i, size)),
  ];
  return reasons.length > 0 ? { ok: false, reasons: reasons.slice(0, 8) } : { ok: true, plan: parsed.data };
}

export interface ShapesKnobs {
  readonly outline: "dark" | "selout";
  readonly shading: boolean;
}

/** 画：背景花纹 → 图元按图层 → 明暗 → 描边。主体一格也没画上即拒收。 */
export function renderShapes(plan: ShapesPlan, size: ArtSize, knobs: ShapesKnobs, seed: bigint): Drawn {
  const { width, height } = size;
  const shapes = plan.shapes as readonly Shape[];
  const owner = ownerMap(shapes, width, height);
  if (!owner.some((r) => r >= 0)) return { ok: false, reasons: ["图元全在画布外，主体一格也没画上"] };
  const parts: Part[] = drawOrder(shapes).map((i) => {
    const s = shapes[i] as Shape;
    return { fill: s.fill, outline: s.outline, shaded: s.type !== "line" };
  });
  const background = renderBackground(plan.background, width, height, seed);
  const rows = compose(background, owner, parts, width, height, knobs);
  return {
    ok: true,
    drawing: {
      title: plan.title.trim(),
      grid: { width, height, rows },
      detail: `${shapes.length} 个图元、背景 ${plan.background.ground} + ${plan.background.scatter}`,
    },
  };
}

const Params = chainParams(
  {
    ...textChainShape,
    outline: choice({ dark: "统一深色", selout: "选择性描边" })
      .default("dark")
      .meta({ title: "部件描边", description: "部件之间的描边色：dark 统一深色，selout 用部件自己暗一档的颜色" }),
    shading: z.boolean().default(true).meta({ title: "明暗", description: "部件右下内缘加暗部、左上加高光" }),
  },
  { candidates: { min: 1, max: 6, default: 3 }, count: 1 },
);
type P = z.output<typeof Params> & TextChainParams;

const spec: TextChainSpec<P> = {
  chain: LLM_SHAPES,
  request: shapesRequest,
  draw: (output, size, params, seed) => {
    const checked = checkShapes(output, size);
    return checked.ok ? renderShapes(checked.plan, size, params, seed) : checked;
  },
};

export const artLlmShapes = defineJob({
  type: `bead_bus2.${LLM_SHAPES.key}`,
  title: LLM_SHAPES.title,
  description:
    "文本模型按题材（可填，不填按种子从角色池抽）输出图元清单（椭圆、圆角矩形、多边形、线段，带颜色、描边与图层）与背景花纹参数；程序严格校验，按格心采样栅格化，合成背景花纹、明暗与深色描边，出若干候选（默认 3），共用评估器评估、共用选择器挑选后落件。付费（文本模型），不合格的输出如实拒收",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  max_items: 6,
  child_types: ["texts.generate"],
  paid: true,
  errors: ["BEAD_BUS2_NO_WORDS", "BEAD_BUS2_WRITE_FAILED", "BEAD_BUS2_WRITE_INVALID", "BEAD_BUS2_ARTWORK_NOT_ADMITTED"],
  params: Params,
  steps: [{ key: "subjects", title: "定题材" }],
  // 并发的文本子 Job（每个一次 120 s 的供应商请求加排队）都在这个截止之内。
  timeout_ms: 600_000,
  run: (ctx, params) => runTextChain(ctx as never, spec, params as P),
});
