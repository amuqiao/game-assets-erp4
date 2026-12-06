// 像素画链路「元胞斑块」（B2-0016 §7）：多状态多数表决元胞自动机（`automaton.ts`）生成斑块场，每个标签一种填充色；
// 区域之间按像素画的选择性描边（selective outlining，描边用区域自身色系更深一档）加 1 珠描边，描边落在编号大的一侧，
// 保证只有 1 珠宽；较大的区域左上内侧加 2 珠的白高光（成对，不是孤点）。纯程序、免费、确定。
// 每个候选种子分两条子流：取色与斑块场。
import { choice, z } from "@erp4/sdk";
import { SplitMix64, splitMix64 } from "../../../../shared/random.ts";
import type { ArtSize } from "../../sizes.ts";
import { type ChainCandidate, type ChainInfo, chainParams, defineLeafChain } from "../kit.ts";
import { patchField, regions } from "./automaton.ts";

export const CELLULAR: ChainInfo = { key: "art_cellular", title: "元胞斑块", version: 1, source_kind: "procedural" };

export const CellularParams = chainParams(
  {
    colors: z.int().min(3).max(6).default(4).meta({
      title: "填充色数",
      description: "斑块用几种填充色（3–6，默认 4）；每种再配一种描边色，另有斑点两色、斑点黑圈与白高光",
    }),
    levels: z
      .int()
      .min(1)
      .max(4)
      .default(3)
      .meta({ title: "斑块尺度", description: "逐级放大的级数（1–4，默认 3）；斑块典型尺度约 2^级数 格" }),
    iterations: z
      .int()
      .min(1)
      .max(4)
      .default(3)
      .meta({ title: "平滑轮数", description: "每级多数表决的轮数（1–4，默认 3）；越多边缘越圆、碎块越少" }),
    spots: z.number().min(0).max(0.7).default(0.5).meta({
      title: "斑点密度",
      description: "斑块内部二值元胞自动机的初值活格比例（0–0.7，默认 0.5）；0 即不加斑点",
    }),
    outline: choice({ shade: "同色系深一档", dark: "统一黑色" })
      .default("shade")
      .meta({ title: "描边", description: "区域间 1 珠描边的颜色；默认用区域自身色系更深一档" }),
  },
  { candidates: { min: 1, max: 16, default: 4 }, count: 1 },
);
type P = z.output<typeof CellularParams>;

/** 填充色 → 描边色（同色系更深一档）。 */
const SHADE: Readonly<Record<string, string>> = {
  c: "b",
  e: "g",
  f: "y",
  g: "h",
  j: "k",
  l: "w",
  m: "l",
  n: "y",
  o: "n",
  p: "q",
  q: "r",
  s: "r",
  t: "u",
  u: "v",
  w: "v",
  x: "w",
  y: "i",
};
const DARK = "a";
const HIGHLIGHT = "d";
/** 区域至少多大才加高光。 */
const HIGHLIGHT_MIN = 12;

/** 斑点色候选（亮色、浅色）。 */
const SPOT_COLORS = ["d", "e", "m", "o", "p", "t", "x", "f"] as const;
/** 斑块交界的扰动概率。 */
const JITTER = 0.4;
/** 斑点场的放大级数。 */
const SPOT_LEVELS = 2;
/** 斑点至少几珠。 */
const SPOT_MIN = 3;
/** 斑点用几种颜色。 */
const SPOT_COLOR_COUNT = 2;

/** 取 `count` 种填充色：填充色与描边色两两不同，也不与 `used` 里的颜色相同。 */
function pickFills(count: number, used: Set<string>, rng: SplitMix64): string[] {
  const pool = Object.keys(SHADE);
  const fills: string[] = [];
  while (fills.length < count && pool.length > 0) {
    const fill = pool.splice(rng.below(pool.length), 1)[0] as string;
    const shade = SHADE[fill] as string;
    if (used.has(fill) || used.has(shade) || fill === shade) continue;
    used.add(fill);
    used.add(shade);
    fills.push(fill);
  }
  if (fills.length < count) throw new Error(`could not pick ${count} fill colors`);
  return fills;
}

const FILL = 0;
const EDGE = 1;
const SPOT = 2;
const RING = 3;

function candidate(p: P, width: number, height: number, seed: bigint): ChainCandidate {
  const [colorSeed, fieldSeed, spotSeed] = splitMix64(seed, 3) as [bigint, bigint, bigint];
  const colorRng = new SplitMix64(colorSeed);
  const spotPool: string[] = [...SPOT_COLORS];
  const spotColors = Array.from(
    { length: SPOT_COLOR_COUNT },
    () => spotPool.splice(colorRng.below(spotPool.length), 1)[0] as string,
  );
  const fills = pickFills(p.colors, new Set([DARK, HIGHLIGHT, ...spotColors]), colorRng);
  const field = patchField(
    { width, height, labels: p.colors, levels: p.levels, jitter: JITTER, iterations: p.iterations, threshold: 5 },
    new SplitMix64(fieldSeed),
  );
  const { id, count } = regions(field, width, height);
  const size = new Int32Array(count);
  for (const r of id) size[r] = (size[r] as number) + 1;
  const regionAt = (x: number, y: number) =>
    x < 0 || y < 0 || x >= width || y >= height ? -1 : (id[x + y * width] as number);
  // 第一层：斑块与区域间描边（落在编号大的一侧，1 珠宽）。
  const kind = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const r = regionAt(x, y);
      // 看 8 邻：斜向相接处也补一珠，描边在四连通意义下连成线，不会沿斜边碎成一串孤点。
      let edge = false;
      for (let dy = -1; dy <= 1 && !edge; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const n = regionAt(x + dx, y + dy);
          if (n >= 0 && n < r) {
            edge = true;
            break;
          }
        }
      kind[x + y * width] = edge ? EDGE : FILL;
    }
  // 第二层：斑块内部再跑一次二值 B5678/S45678 得到斑点，斑点只落在离区域边缘 ≥ 2 珠的格里，外圈 1 珠黑描边，
  // 形成「斑块里套斑点」的嵌套结构。
  const spotField = patchField(
    {
      width,
      height,
      labels: 2,
      levels: SPOT_LEVELS,
      jitter: JITTER,
      iterations: 2,
      threshold: 5,
      weights: [1 - p.spots, p.spots],
    },
    new SplitMix64(spotSeed),
  );
  const deep = (x: number, y: number) => {
    const r = regionAt(x, y);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (regionAt(nx, ny) !== r || kind[nx + ny * width] !== FILL) return false;
      }
    return true;
  };
  const deepMask = Uint8Array.from({ length: width * height }, (_, at) =>
    deep(at % width, Math.floor(at / width)) ? 1 : 0,
  );
  for (let at = 0; at < kind.length; at++) if (spotField[at] === 1 && deepMask[at] === 1) kind[at] = SPOT;
  // 削到太小的斑点（不足 SPOT_MIN 珠）退回填充，免得成了带圈的孤点。
  const spotMask = Uint8Array.from(kind, (k) => (k === SPOT ? 1 : 0));
  const spotRegions = regions(spotMask, width, height);
  const spotSize = new Int32Array(spotRegions.count);
  for (const r of spotRegions.id) spotSize[r] = (spotSize[r] as number) + 1;
  for (let at = 0; at < kind.length; at++)
    if (kind[at] === SPOT && (spotSize[spotRegions.id[at] as number] as number) < SPOT_MIN) kind[at] = FILL;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (kind[x + y * width] !== FILL) continue;
      const near = [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ].some(
        ([nx, ny]) =>
          regionAt(nx as number, ny as number) >= 0 && kind[(nx as number) + (ny as number) * width] === SPOT,
      );
      if (near) kind[x + y * width] = RING;
    }
  // 斑点按连通块各取一种斑点色。
  const spotOf = new Int32Array(width * height).fill(-1);
  const spotColorOf: string[] = [];
  for (let start = 0; start < width * height; start++) {
    if (kind[start] !== SPOT || spotOf[start] !== -1) continue;
    const k = spotColorOf.length;
    spotColorOf.push(spotColors[colorRng.below(spotColors.length)] as string);
    const queue = [start];
    spotOf[start] = k;
    for (let head = 0; head < queue.length; head++) {
      const at = queue[head] as number;
      const x = at % width;
      const y = Math.floor(at / width);
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ] as const) {
        if (regionAt(nx, ny) < 0) continue;
        const n = nx + ny * width;
        if (kind[n] !== SPOT || spotOf[n] !== -1) continue;
        spotOf[n] = k;
        queue.push(n);
      }
    }
  }
  const out = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => {
      const at = x + y * width;
      const fill = fills[field[at] as number] as string;
      switch (kind[at]) {
        case EDGE:
          return p.outline === "dark" ? DARK : (SHADE[fill] as string);
        case SPOT:
          return spotColorOf[spotOf[at] as number] as string;
        case RING:
          return DARK;
        default:
          return fill;
      }
    }),
  );
  // 高光：每个够大的区域，取扫描序第一处横向 2 珠、四周都是本区填充的位置放白高光（成对，不是孤点）。
  const lit = new Uint8Array(count);
  const plain = (x: number, y: number, r: number) => regionAt(x, y) === r && kind[x + y * width] === FILL;
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 2; x++) {
      const r = regionAt(x, y);
      if (lit[r] === 1 || (size[r] as number) < HIGHLIGHT_MIN) continue;
      const fits =
        plain(x - 1, y, r) &&
        plain(x, y, r) &&
        plain(x + 1, y, r) &&
        plain(x + 2, y, r) &&
        plain(x, y - 1, r) &&
        plain(x + 1, y - 1, r) &&
        plain(x, y + 1, r) &&
        plain(x + 1, y + 1, r);
      if (!fits) continue;
      (out[y] as string[])[x] = HIGHLIGHT;
      (out[y] as string[])[x + 1] = HIGHLIGHT;
      lit[r] = 1;
    }
  return {
    grid: { width, height, rows: out.map((r) => r.join("")) },
    fidelity: null,
    detail: `${p.colors} 色、尺度 ${p.levels} 级、平滑 ${p.iterations} 轮、斑点 ${p.spots}、${count} 个斑块`,
  };
}

/** 全部候选：候选种子是 `splitMix64(seed, candidates)` 的前缀（加候选数不改前面的候选）。 */
export function cellularCandidates(p: P, size: ArtSize, seed: number): ChainCandidate[] {
  return splitMix64(BigInt(seed), p.candidates).map((s) => candidate(p, size.width, size.height, s));
}

export const artCellular = defineLeafChain(
  {
    ...CELLULAR,
    description:
      "多状态多数表决元胞自动机（洞穴生成 B5678/S45678 平滑规则的多色推广）生成斑块场，区域之间加 1 珠同色系描边、大区域加白高光；出若干候选（默认 4），共用评估器评估、共用选择器挑选后落件。免费、同参数同种子同图",
  },
  CellularParams,
  cellularCandidates,
);
