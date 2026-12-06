// 瓦片拼接（B2-0016 §7「瓦片拼接」）：手画瓦片拼成忙碌的背景，再放一个由瓦片放大组合的大主体。纯函数、确定。
// - 底纹：4×4 两色底纹（格纹 / 斜纹 / 棋盘）铺满，随机起点。
// - 点缀：按砖缝错位的格点放瓦片（Wang 瓦片的思路：每个格点的瓦片受已放邻格约束），每个格点抽 K 个（瓦片、配色、
//   ±1 抖动）方案，按 Efros–Freeman 图像拼接的「最小误差选块」取代价最小的一个：与已放瓦片或主体重叠的像素代价很大
//   （等于不允许重叠，接缝因此无需切割），与左、上、左上、右上邻格同瓦片 / 同配色各加罚，出画布的像素小罚；最小代价
//   仍有重叠即空着这个格点。小点缀用副色描边，大点缀与主体用黑描边。
// - 主体：一块大瓦片放大 `scale` 倍居中，配两块小瓦片放大 2 倍作陪衬，可爱的脸（眼睛、高光、嘴、腮红）画在主瓦片上；
//   放大后的瓦片描边先并入邻近色块，再在外轮廓与色块交界处重画 1 珠宽的闭合描边。
import { SplitMix64 } from "../../../../shared/random.ts";
import type { Grid } from "../../image.ts";
import { BIG_TILES, PATTERNS, type Role, SMALL_TILES, SUBJECT_TILES, type SubjectKind, type Tile } from "./tiles.ts";

export interface QuiltOptions {
  /** 点缀格点的间距（格）。 */
  readonly step: number;
  /** 主体瓦片的放大倍数。 */
  readonly scale: number;
  /** 底纹放大倍数（每个底纹像素占几格）。 */
  readonly pattern_scale: number;
  /** 主体瓦片；`auto` 按种子抽。 */
  readonly subject: SubjectKind | "auto";
}

export interface Quilt {
  readonly grid: Grid;
  readonly detail: string;
}

/** 描边与高光固定：黑、白。 */
const OUTLINE = "a";
const HIGHLIGHT = "d";
/** 底纹的两色（浅色，衬得出点缀）。 */
const BACKGROUNDS: readonly (readonly [string, string])[] = [
  ["m", "d"],
  ["t", "d"],
  ["e", "o"],
  ["x", "m"],
  ["p", "e"],
  ["f", "e"],
];
/** 点缀与主体的配色（主色、副色），都是饱和色。 */
const COLORWAYS: readonly (readonly [string, string])[] = [
  ["j", "o"],
  ["l", "o"],
  ["n", "j"],
  ["o", "n"],
  ["q", "p"],
  ["s", "t"],
  ["u", "t"],
  ["w", "x"],
  ["l", "j"],
];
/** 小点缀的边长。 */
const SMALL_SIZE = (SMALL_TILES[0] as Tile).rows.length;
/** 每个格点抽几个方案。 */
const TRIES = 6;
const OVERLAP = 100;

const shuffle = <T>(items: readonly T[], rng: SplitMix64): T[] => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
};

const roleAt = (t: Tile, x: number, y: number) => (t.rows[y] as string)[x] as Role;
const mirror = (t: Tile): Tile => ({ key: t.key, rows: t.rows.map((r) => [...r].reverse().join("")) });
const tileByKey = (key: string): Tile => {
  const found = [...BIG_TILES, ...SMALL_TILES].find((t) => t.key === key);
  if (found === undefined) throw new Error(`unknown tile ${key}`);
  return found;
};

/** 主体的一块：放大后的瓦片与它的配色。 */
interface Part {
  readonly tile: Tile;
  readonly scale: number;
  readonly x: number;
  readonly y: number;
  readonly colors: readonly [string, string];
}

/** 瓦片里的色块：同角色四连通的像素同号（描边与透明为 -1），读序编号。 */
export function tilePatches(t: Tile): Int32Array {
  const h = t.rows.length;
  const w = (t.rows[0] as string).length;
  const ids = new Int32Array(w * h).fill(-1);
  let next = 0;
  for (let start = 0; start < w * h; start++) {
    const role = roleAt(t, start % w, Math.floor(start / w));
    if (role === "O" || role === "." || ids[start] !== -1) continue;
    const stack = [start];
    ids[start] = next;
    while (stack.length > 0) {
      const p = stack.pop() as number;
      const [x, y] = [p % w, Math.floor(p / w)];
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ] as const) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (ids[q] === -1 && roleAt(t, nx, ny) === role) {
          ids[q] = next;
          stack.push(q);
        }
      }
    }
    next++;
  }
  return ids;
}

/**
 * 主体图层：每格的颜色（null 为不属于主体）。各块按顺序叠（后画的盖住先画的），瓦片描边（`O`）先按读序向四邻
 * 借色并入色块，再在主体外轮廓、块与块、色块与色块的交界重画 1 珠描边（交界只描一侧：本格与右、下邻格不同即描）。
 */
function subjectLayer(width: number, height: number, parts: readonly Part[]): (string | null)[] {
  const region = new Int32Array(width * height).fill(-1);
  const color: (string | null)[] = new Array(width * height).fill(null);
  parts.forEach((part, index) => {
    const size = part.tile.rows.length;
    const span = (part.tile.rows[0] as string).length;
    const patches = tilePatches(part.tile);
    for (let y = 0; y < size * part.scale; y++)
      for (let x = 0; x < span * part.scale; x++) {
        const gx = part.x + x;
        const gy = part.y + y;
        if (gx < 0 || gy < 0 || gx >= width || gy >= height) continue;
        const role = roleAt(part.tile, Math.floor(x / part.scale), Math.floor(y / part.scale));
        if (role === ".") continue;
        const p = gy * width + gx;
        // 描边先记为「待借色」（-2 - 块号），色块记 块号 × 64 + 瓦片里的色块序号（同色但被描边隔开的花瓣各是一块）。
        if (role === "O") {
          region[p] = -2 - index;
          color[p] = null;
        } else {
          region[p] = index * 64 + (patches[Math.floor(y / part.scale) * span + Math.floor(x / part.scale)] as number);
          color[p] = role === "A" ? part.colors[0] : role === "B" ? part.colors[1] : HIGHLIGHT;
        }
      }
  });
  // 描边像素向同块的四邻借色（读序、反复直到不变）。
  for (let changed = true; changed; ) {
    changed = false;
    for (let p = 0; p < region.length; p++) {
      if ((region[p] as number) > -2) continue;
      const part = -2 - (region[p] as number);
      const x = p % width;
      for (const q of [p - width, p - 1, p + 1, p + width]) {
        if (q < 0 || q >= region.length || Math.abs((q % width) - x) > 1) continue;
        const r = region[q] as number;
        if (r >= 0 && Math.floor(r / 64) === part) {
          region[p] = r;
          color[p] = color[q] as string;
          changed = true;
          break;
        }
      }
    }
  }
  // 借不到色的（整块都是描边）就当主色。
  for (let p = 0; p < region.length; p++)
    if ((region[p] as number) <= -2) {
      const part = parts[-2 - (region[p] as number)] as Part;
      region[p] = (-2 - (region[p] as number)) * 64;
      color[p] = part.colors[0];
    }
  const out = [...color];
  const inside = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && (region[y * width + x] as number) >= 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!inside(x, y)) continue;
      const r = region[y * width + x] as number;
      const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
      const seam =
        (inside(x + 1, y) && region[y * width + x + 1] !== r) ||
        (inside(x, y + 1) && region[(y + 1) * width + x] !== r);
      if (edge || seam) out[y * width + x] = OUTLINE;
    }
  return out;
}

/** 主瓦片上的脸：两只带高光的眼睛、嘴、腮红（按放大倍数缩放）。 */
function drawFace(cells: (string | null)[], width: number, main: Part, blush: string) {
  const size = 8 * main.scale;
  const cx = main.x + size / 2;
  const cy = main.y + Math.floor(size / 2);
  const eyeW = Math.max(2, main.scale - 1);
  const eyeH = eyeW + 1;
  const gap = Math.max(2, main.scale);
  const put = (x: number, y: number, key: string) => {
    const p = y * width + x;
    if (x >= 0 && x < width && p >= 0 && p < cells.length && cells[p] !== null) cells[p] = key;
  };
  for (const left of [Math.floor(cx - gap / 2 - eyeW), Math.ceil(cx + gap / 2)]) {
    for (let y = 0; y < eyeH; y++) for (let x = 0; x < eyeW; x++) put(left + x, cy - eyeH + y, OUTLINE);
    put(left, cy - eyeH, HIGHLIGHT);
    put(left - 1, cy + 1, blush);
    put(left + eyeW, cy + 1, blush);
  }
  // 嘴：一珠宽的小 w。
  const mx = Math.floor(cx) - 1;
  put(mx, cy + 1, OUTLINE);
  put(mx + 1, cy + 2, OUTLINE);
  put(mx + 2, cy + 1, OUTLINE);
}

/** 一张瓦片拼接画。 */
export function quilt(width: number, height: number, seed: bigint, o: QuiltOptions): Quilt {
  const rng = new SplitMix64(seed);
  const [bgP, bgQ] = BACKGROUNDS[rng.below(BACKGROUNDS.length)] as readonly [string, string];
  const pattern = PATTERNS[rng.below(PATTERNS.length)] as (typeof PATTERNS)[number];
  const ways = shuffle(
    COLORWAYS.filter((w) => w[0] !== bgP && w[0] !== bgQ),
    rng,
  );
  const subjectWay = ways[0] as readonly [string, string];
  const motifWays = ways.slice(1, 5);
  const kind: SubjectKind =
    o.subject === "auto" ? (SUBJECT_TILES[rng.below(SUBJECT_TILES.length)] as SubjectKind) : o.subject;

  // 主体：主瓦片放大居中，两块陪衬放大 2 倍贴在下方两侧（花配叶子，其余配小点缀）。
  const mainSize = 8 * o.scale;
  const main: Part = {
    tile: tileByKey(kind),
    scale: o.scale,
    x: Math.floor((width - mainSize) / 2),
    y: Math.floor((height - mainSize) / 2) - 2,
    colors: subjectWay,
  };
  const accentWay = (motifWays[0] ?? subjectWay) as readonly [string, string];
  const accentTile = kind === "flower" ? tileByKey("leaf") : (SMALL_TILES[rng.below(SMALL_TILES.length)] as Tile);
  const accentSize = accentTile.rows.length * 2;
  const accents: Part[] = [
    {
      tile: accentTile,
      scale: 2,
      x: main.x - accentSize / 2,
      y: main.y + mainSize - accentSize / 2,
      colors: accentWay,
    },
    {
      tile: mirror(accentTile),
      scale: 2,
      x: main.x + mainSize - accentSize / 2,
      y: main.y + mainSize - accentSize / 2,
      colors: kind === "flower" ? accentWay : ((motifWays[1] ?? accentWay) as readonly [string, string]),
    },
  ];
  const subject = subjectLayer(width, height, [...accents, main]);
  drawFace(subject, width, main, kind === "heart" ? "f" : "l");
  // 主体外扩 1 格的禁放区：点缀不贴主体描边。
  const blocked = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (subject[y * width + x] !== null)
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx >= 0 && ny >= 0 && nx < width && ny < height) blocked[ny * width + nx] = 1;
          }

  // 底纹。
  const ox = rng.below(4 * o.pattern_scale);
  const oy = rng.below(4 * o.pattern_scale);
  const cells: string[] = Array.from({ length: width * height }, (_, p) => {
    const at = (v: number) => Math.floor(v / o.pattern_scale) % 4;
    const ch = (pattern.rows[at(Math.floor(p / width) + oy)] as string)[at((p % width) + ox)];
    return ch === "P" ? bgP : bgQ;
  });

  // 点缀：砖缝格点，逐点按最小代价选方案。
  const motifs = [...BIG_TILES.filter((t) => t.key !== kind), ...SMALL_TILES];
  const taken = new Uint8Array(width * height);
  const slots = new Map<string, { tile: string; way: number }>();
  let placed = 0;
  const step = o.step;
  for (let row = 0, sy = -2; sy < height; row++, sy += step)
    for (let col = 0, sx = -2 + (row % 2 === 0 ? 0 : Math.floor(step / 2)); sx < width; col++, sx += step) {
      let best: { cost: number; tile: Tile; way: number; x: number; y: number } | null = null;
      for (let k = 0; k < TRIES; k++) {
        const t = motifs[rng.below(motifs.length)] as Tile;
        const flip = rng.below(2) === 1;
        const candidate = flip ? mirror(t) : t;
        const way = rng.below(motifWays.length);
        const x = sx + rng.below(3) - 1;
        const y = sy + rng.below(3) - 1;
        let cost = 0;
        for (let ty = 0; ty < candidate.rows.length; ty++)
          for (let tx = 0; tx < (candidate.rows[0] as string).length; tx++) {
            if (roleAt(candidate, tx, ty) === ".") continue;
            const gx = x + tx;
            const gy = y + ty;
            if (gx < 0 || gy < 0 || gx >= width || gy >= height) {
              cost += 0.2;
              continue;
            }
            const p = gy * width + gx;
            if (taken[p] === 1 || blocked[p] === 1) cost += OVERLAP;
          }
        for (const [dc, dr] of [
          [-1, 0],
          [0, -1],
          [-1, -1],
          [1, -1],
        ] as const) {
          const near = slots.get(`${col + dc},${row + dr}`);
          if (near === undefined) continue;
          if (near.tile === t.key) cost += 8;
          if (near.way === way) cost += 6;
        }
        if (best === null || cost < best.cost) best = { cost, tile: candidate, way, x, y };
      }
      const chosen = best as NonNullable<typeof best>;
      if (chosen.cost >= OVERLAP) continue;
      const [ca, cb] = motifWays[chosen.way] as readonly [string, string];
      for (let ty = 0; ty < chosen.tile.rows.length; ty++)
        for (let tx = 0; tx < (chosen.tile.rows[0] as string).length; tx++) {
          const role = roleAt(chosen.tile, tx, ty);
          const gx = chosen.x + tx;
          const gy = chosen.y + ty;
          if (role === "." || gx < 0 || gy < 0 || gx >= width || gy >= height) continue;
          const p = gy * width + gx;
          taken[p] = 1;
          // 小点缀用副色描边（彩色描边），大点缀用黑描边：黑描边全压在一色上会让描边覆盖率远高于竞品。
          const line = chosen.tile.rows.length === SMALL_SIZE ? cb : OUTLINE;
          cells[p] = role === "O" ? line : role === "A" ? ca : role === "B" ? cb : HIGHLIGHT;
        }
      slots.set(`${col},${row}`, { tile: chosen.tile.key, way: chosen.way });
      placed++;
    }

  for (let p = 0; p < cells.length; p++) if (subject[p] !== null) cells[p] = subject[p] as string;
  return {
    grid: {
      width,
      height,
      rows: Array.from({ length: height }, (_, y) => cells.slice(y * width, (y + 1) * width).join("")),
    },
    detail: `主体 ${kind} ×${o.scale}、底纹 ${pattern.key}×${o.pattern_scale}、点缀 ${placed} 块、间距 ${step}`,
  };
}
