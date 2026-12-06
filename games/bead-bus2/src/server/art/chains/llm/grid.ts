// 像素画链路「模型直写网格」（B2-0016 §7）：文本模型直接写主体的字符网格（字符 = 调色板键，`.` = 背景），默认半分辨率
// （38×52 写 19×26），外加背景花纹参数。程序严格校验行数、列数与字符，不合格如实拒收（不补不修）；合格后半分辨率按
// Scale2x 放大 2 倍，铺背景花纹，同色块按部件加明暗（与「模型画矢量」同一套合成），再补主体外缘的深色描边（外描、四邻）。付费（文本模型），画法确定。
import { choice, defineJob, z } from "@erp4/sdk";
import { EMPTY_CELL } from "../../../../shared/palette.ts";
import type { ArtSize } from "../../sizes.ts";
import { type ChainInfo, chainParams } from "../kit.ts";
import { renderBackground } from "./background.ts";
import { compose, type Part } from "./compose.ts";
import {
  BACKGROUND_HELP,
  BackgroundOut,
  issuesOf,
  jsonSchemaOf,
  PALETTE_KEYS,
  paletteText,
  titleProblem,
} from "./request.ts";
import { type Drawn, runTextChain, type TextChainParams, type TextChainSpec, textChainShape } from "./text-chain.ts";

export const LLM_GRID: ChainInfo = {
  key: "art_llm_grid",
  title: "模型直写网格",
  version: 1,
  source_kind: "generated",
};

export type Resolution = "half" | "full";
const factorOf = (r: Resolution) => (r === "half" ? 2 : 1);

/** 模型写的网格尺寸：半分辨率是目标的一半（预设宽高都是偶数）。 */
export function writtenSize(size: ArtSize, resolution: Resolution): { width: number; height: number } {
  const f = factorOf(resolution);
  if (size.width % f !== 0 || size.height % f !== 0)
    throw new RangeError(`${size.width}x${size.height} cannot be written at ${resolution} resolution`);
  return { width: size.width / f, height: size.height / f };
}

/** 模型的输出：构图打算（只进报告）、名称、背景花纹与主体网格的行。 */
export const GridOut = z.strictObject({
  plan: z.string(),
  title: z.string(),
  background: BackgroundOut,
  rows: z.array(z.string()),
});
export type GridPlan = z.output<typeof GridOut>;

/** 手写的小样例（不是竞品数据）：12×12 的蘑菇，示意 `.` 背景与五官。 */
const EXAMPLE_ROWS = [
  "............",
  "....jjjj....",
  "..jjjdjjjj..",
  ".jjdjjjjdjj.",
  ".jjjjjjjjjj.",
  "jjdjjjjjjdjj",
  "jjjjjjjjjjjj",
  "...eeeeee...",
  "...eaeeae...",
  "...eeeeee...",
  "...eelaee...",
  "....eeee....",
];

export function gridSystemPrompt(size: ArtSize, resolution: Resolution): string {
  const { width: w, height: h } = writtenSize(size, resolution);
  return [
    `You draw a cute, chunky pixel-art subject directly as a character grid of exactly ${h} rows, each exactly ${w} characters.`,
    resolution === "half"
      ? `The program scales it up 2x (Scale2x) to the final ${size.width}x${size.height} bead grid, so one character is a 2x2 block.`
      : `It is the final ${size.width}x${size.height} bead grid.`,
    `Each character is a palette key (one of ${PALETTE_KEYS.join("")}) or "." for background; no other characters, no spaces.`,
    "Draw ONE cute subject, very large, centered, covering about 60-70% of the grid, with a clear silhouette and a cartoon face if it is a creature or food. Use 4-8 saturated colors for the subject, each part a solid block of one color, with dark keys for eyes, mouth and inner lines.",
    "The program adds a dark outline around the whole subject and fills every '.' with the background pattern, so do not draw the outermost outline or any background yourself.",
    BACKGROUND_HELP,
    `Palette (key hex name):\n${paletteText()}`,
    `Example (a mushroom on a small 12x12 grid; your grid is ${w}x${h}):\n${EXAMPLE_ROWS.join("\n")}`,
    `Before writing rows, count: "rows" must have exactly ${h} strings of exactly ${w} characters.`,
  ].join("\n");
}

export const gridRequest = (subject: string, size: ArtSize, params: TextChainParams & { resolution: Resolution }) => {
  const { width, height } = writtenSize(size, params.resolution);
  return {
    messages: [
      { role: "system" as const, content: gridSystemPrompt(size, params.resolution) },
      { role: "user" as const, content: JSON.stringify({ subject, grid: `${width}x${height}` }) },
    ],
    output: { kind: "JSON" as const, name: "bead_grid", schema: jsonSchemaOf(GridOut) },
    max_output_tokens: 12_000,
    reasoning_effort: params.reasoning,
  };
};

const ALLOWED = new Set([...PALETTE_KEYS, EMPTY_CELL]);
/** 逐条列出的原因上限（其余合计一条）。 */
const REASONS_MAX = 8;

/**
 * 严格校验主体网格：行数、每行列数、每个字符（调色板键或 `.`）、至少一格主体，外加名称。不合格逐条给原因（行号、
 * 列号从 1 数），超过上限的合计一条。
 */
export function parseSubjectGrid(
  rows: readonly string[],
  width: number,
  height: number,
): { readonly ok: true; readonly rows: readonly string[] } | { readonly ok: false; readonly reasons: string[] } {
  const reasons: string[] = [];
  if (rows.length !== height) reasons.push(`行数 ${rows.length}，应为 ${height}`);
  rows.forEach((row, y) => {
    const chars = [...row];
    if (chars.length !== width) reasons.push(`第 ${y + 1} 行 ${chars.length} 列，应为 ${width}`);
    const bad = chars.flatMap((c, x) => (ALLOWED.has(c) ? [] : [`第 ${y + 1} 行第 ${x + 1} 列「${c}」不是调色板键`]));
    reasons.push(...bad);
  });
  if (reasons.length === 0 && rows.every((r) => [...r].every((c) => c === EMPTY_CELL)))
    reasons.push("没有主体：全是背景 .");
  if (reasons.length > REASONS_MAX)
    return { ok: false, reasons: [...reasons.slice(0, REASONS_MAX), `另有 ${reasons.length - REASONS_MAX} 处`] };
  return reasons.length > 0 ? { ok: false, reasons } : { ok: true, rows };
}

/**
 * 主体网格的部件：同色四连通块各算一个部件，按面积从大到小排绘制名次（小块如眼睛、斑点在上），背景为 -1。
 * 这样明暗按「露向更大的块或背景的右下内缘」加暗部，与「模型画矢量」同一套合成。
 */
export function subjectParts(
  rows: readonly string[],
  width: number,
  height: number,
): { owner: Int16Array; parts: Part[] } {
  const comp = new Int32Array(width * height).fill(-1);
  const blocks: { fill: string; cells: number[] }[] = [];
  for (let start = 0; start < width * height; start++) {
    const fill = (rows[Math.floor(start / width)] as string)[start % width] as string;
    if (fill === EMPTY_CELL || (comp[start] as number) >= 0) continue;
    const cells = [start];
    comp[start] = blocks.length;
    for (let head = 0; head < cells.length; head++) {
      const at = cells[head] as number;
      const x = at % width;
      const y = Math.floor(at / width);
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ] as const) {
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const n = ny * width + nx;
        if ((comp[n] as number) < 0 && (rows[ny] as string)[nx] === fill) {
          comp[n] = blocks.length;
          cells.push(n);
        }
      }
    }
    blocks.push({ fill, cells });
  }
  const order = blocks
    .map((_, i) => i)
    .sort((a, b) => (blocks[b]?.cells.length ?? 0) - (blocks[a]?.cells.length ?? 0) || a - b);
  const rank = new Int32Array(blocks.length);
  order.forEach((b, r) => {
    rank[b] = r;
  });
  const owner = Int16Array.from(comp, (c) => (c < 0 ? -1 : (rank[c] as number)));
  const parts = order.map((b) => ({ fill: (blocks[b] as { fill: string }).fill, outline: false, shaded: true }));
  return { owner, parts };
}

/**
 * Scale2x（EPX / AdvMAME2x，Andrea Mazzoleni 的 scale2x 项目）：按上下左右四邻把每格放成 2×2，斜边成 1 格台阶而不是
 * 2 格台阶，像素画放大的通行做法。规则：P 的上 A、右 B、左 C、下 D；左上 = (C==A && C!=D && A!=B) ? A : P，
 * 右上 = (A==B && A!=C && B!=D) ? B : P，左下 = (D==C && D!=B && C!=A) ? C : P，右下 = (B==D && B!=A && D!=C) ? D : P；出界取 P。
 */
export function scale2x(rows: readonly string[]): string[] {
  const h = rows.length;
  const w = [...(rows[0] ?? "")].length;
  const at = (x: number, y: number, p: string) =>
    x < 0 || x >= w || y < 0 || y >= h ? p : ((rows[y] as string)[x] as string);
  const out: string[] = [];
  for (let y = 0; y < h; y++) {
    let top = "";
    let bottom = "";
    for (let x = 0; x < w; x++) {
      const p = (rows[y] as string)[x] as string;
      const a = at(x, y - 1, p);
      const b = at(x + 1, y, p);
      const c = at(x - 1, y, p);
      const d = at(x, y + 1, p);
      top += (c === a && c !== d && a !== b ? a : p) + (a === b && a !== c && b !== d ? b : p);
      bottom += (d === c && d !== b && c !== a ? c : p) + (b === d && b !== a && d !== c ? d : p);
    }
    out.push(top, bottom);
  }
  return out;
}

/** 画：放大主体 → 铺背景花纹 → 主体（同色块按部件加明暗）→ 主体外缘描边。 */
export function renderGrid(
  plan: { readonly title: string; readonly background: GridPlan["background"] },
  subjectRows: readonly string[],
  size: ArtSize,
  resolution: Resolution,
  shading: boolean,
  seed: bigint,
): Drawn {
  const { width, height } = size;
  const full = resolution === "half" ? scale2x(subjectRows) : [...subjectRows];
  const background = renderBackground(plan.background, width, height, seed);
  const { owner, parts } = subjectParts(full, width, height);
  const rows = compose(background, owner, parts, width, height, { outline: "dark", shading });
  const share = owner.reduce((s, r) => s + (r >= 0 ? 1 : 0), 0) / (width * height);
  return {
    ok: true,
    drawing: {
      title: plan.title.trim(),
      grid: { width, height, rows },
      detail: `${resolution === "half" ? "半" : "全"}分辨率、主体占 ${Math.round(share * 100)}%、背景 ${plan.background.ground} + ${plan.background.scatter}`,
    },
  };
}

/** 严格校验并画；任一处不合格即拒收。 */
export function drawGrid(
  output: unknown,
  size: ArtSize,
  knobs: { readonly resolution: Resolution; readonly shading: boolean },
  seed: bigint,
): Drawn {
  const { resolution } = knobs;
  const parsed = GridOut.safeParse(output);
  if (!parsed.success) return { ok: false, reasons: issuesOf(parsed.error) };
  const { width, height } = writtenSize(size, resolution);
  const grid = parseSubjectGrid(parsed.data.rows, width, height);
  const title = titleProblem(parsed.data.title);
  const reasons = [...(title === null ? [] : [title]), ...(grid.ok ? [] : grid.reasons)];
  if (reasons.length > 0 || !grid.ok) return { ok: false, reasons };
  return renderGrid(parsed.data, grid.rows, size, resolution, knobs.shading, seed);
}

const Params = chainParams(
  {
    ...textChainShape,
    resolution: choice({ half: "半分辨率", full: "全分辨率" })
      .default("half")
      .meta({ title: "书写分辨率", description: "half 写一半宽高（程序按 Scale2x 放大 2 倍），full 直接写目标尺寸" }),
    shading: z
      .boolean()
      .default(true)
      .meta({ title: "明暗", description: "放大后每个同色块的右下内缘加暗部、左上加高光" }),
  },
  { candidates: { min: 1, max: 6, default: 3 }, count: 1 },
);
type P = z.output<typeof Params> & TextChainParams;

const spec: TextChainSpec<P> = {
  chain: LLM_GRID,
  request: gridRequest,
  draw: (output, size, params, seed) => drawGrid(output, size, params, seed),
};

export const artLlmGrid = defineJob({
  type: `bead_bus2.${LLM_GRID.key}`,
  title: LLM_GRID.title,
  description:
    "文本模型按题材（可填，不填按种子从角色池抽）直接写主体的字符网格（默认半分辨率，字符为调色板键，. 为背景）与背景花纹参数；程序严格校验行列与字符（不合格如实拒收、不补不修），Scale2x 放大、铺背景花纹、同色块加明暗、补主体外缘深色描边，出若干候选（默认 3），共用评估器评估、共用选择器挑选后落件。付费（文本模型）",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product: "artwork",
  max_items: 6,
  child_types: ["texts.generate"],
  paid: true,
  errors: ["BEAD_BUS2_NO_WORDS", "BEAD_BUS2_WRITE_FAILED", "BEAD_BUS2_WRITE_INVALID", "BEAD_BUS2_ARTWORK_NOT_ADMITTED"],
  params: Params,
  steps: [{ key: "subjects", title: "定题材" }],
  timeout_ms: 600_000,
  run: (ctx, params) => runTextChain(ctx as never, spec, params as P),
});
