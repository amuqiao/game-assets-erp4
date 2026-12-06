// 「OpenAI 角色 + 程序背景」的忙碌背景（B2-0016 §7）：按种子出铺满的底（纯色 / 宽斜条 / 地面带之一，竞品的背景多是
// 大片饱和色加稀疏点缀）与几个中等圆斑，上面撒彩纸屑、星星与圆点这类小图形（图形之间留一格空隙，不撒孤立的单点，免得变成平坦区
// 噪点）。纯函数，同种子同图，只用 SplitMix64。
import { PALETTE } from "../../../../shared/palette.ts";
import { SplitMix64 } from "../../../../shared/random.ts";
import { keyDistance, lightness } from "../../process/index.ts";

/** 底纹的种类。 */
export const STRIPES = ["plain", "diagonal", "ground"] as const;

/** 小图形（相对左上角的格位）：横 / 竖短条、2×2 圆点、五格星、L 形彩纸屑。 */
const SHAPES: readonly (readonly (readonly [number, number])[])[] = [
  [
    [0, 0],
    [1, 0],
  ],
  [
    [0, 0],
    [0, 1],
  ],
  [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ],
  [
    [1, 0],
    [0, 1],
    [1, 1],
    [2, 1],
    [1, 2],
  ],
  [
    [0, 0],
    [0, 1],
    [1, 1],
  ],
];

/** 饱和色（不用黑白灰与棕：深色留给描边，竞品背景多是饱和色）。 */
const ACCENT = PALETTE.filter((c) => lightness(c.key) >= 40 && !"abcdeghi".includes(c.key)).map((c) => c.key);
/** 底色用的饱和色。 */
const LIGHT = ACCENT;

export interface Background {
  readonly rows: readonly string[];
  readonly stripe: (typeof STRIPES)[number];
  readonly colors: readonly string[];
  readonly shapes: number;
}

const pick = <T>(rng: SplitMix64, xs: readonly T[]): T => xs[rng.below(xs.length)] as T;

/** 从 `pool` 里按种子挑一个与 `taken` 每色色差都 ≥ `minDelta` 的颜色（挑不到就放宽到不重复）。 */
function distinct(rng: SplitMix64, pool: readonly string[], taken: readonly string[], minDelta: number): string {
  const far = pool.filter((k) => !taken.includes(k) && taken.every((t) => keyDistance(k, t) >= minDelta));
  const options = far.length > 0 ? far : pool.filter((k) => !taken.includes(k));
  return pick(rng, options);
}

/**
 * `busy`（0–1）是彩纸屑的密度：每 100 格大约 `1 + 5·busy` 个小图形。`avoid` 里的颜色（前景用的）不拿来做底色，
 * 让主体从背景里跳出来。
 */
export function busyBackground(
  width: number,
  height: number,
  seed: bigint,
  busy: number,
  avoid: readonly string[] = [],
): Background {
  const rng = new SplitMix64(seed);
  const stripe = pick(rng, STRIPES);
  const lightPool = LIGHT.filter((k) => !avoid.includes(k));
  const base = pick(rng, lightPool.length > 0 ? lightPool : LIGHT);
  const second = distinct(rng, lightPool.length > 1 ? lightPool : LIGHT, [base], 12);
  const confetti: string[] = [];
  for (let i = 0; i < 3; i++) confetti.push(distinct(rng, ACCENT, [base, second, ...confetti], 20));
  const band = 6 + rng.below(4);
  const ground = Math.round(height * (0.7 + 0.1 * (rng.below(3) / 2)));
  const cells: string[][] = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => {
      const on =
        stripe === "diagonal" ? Math.floor((x + y) / band) % 2 === 1 : stripe === "ground" ? y >= ground : false;
      return on ? second : base;
    }),
  );
  // 中等的圆斑（泡泡、云朵）：半径 2–4 格，第三种底色，把大片底色切成中等大小的区域（竞品背景的区域大小分布）。
  const blob = distinct(rng, LIGHT, [base, second, ...confetti], 12);
  const blobs = Math.round((width * height) / 150);
  for (let b = 0; b < blobs; b++) {
    const [cx, cy, r] = [rng.below(width), rng.below(height), 2 + rng.below(3)];
    for (let y = Math.max(0, cy - r); y <= Math.min(height - 1, cy + r); y++)
      for (let x = Math.max(0, cx - r); x <= Math.min(width - 1, cx + r); x++)
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r + r) (cells[y] as string[])[x] = blob;
  }
  // 彩纸屑：随机位置，图形外扩一格内已有图形就跳过（图形之间留空隙，块数稳定、不粘连）。
  const used = new Uint8Array(width * height);
  const target = Math.round(((1 + 5 * busy) * width * height) / 100);
  let placed = 0;
  for (let attempt = 0; attempt < target * 8 && placed < target; attempt++) {
    const shape = pick(rng, SHAPES);
    const [ox, oy] = [rng.below(width), rng.below(height)];
    const at = shape.map(([dx, dy]) => [ox + dx, oy + dy] as const);
    if (at.some(([x, y]) => x >= width || y >= height)) continue;
    const blocked = at.some(([x, y]) => {
      for (let ny = y - 1; ny <= y + 1; ny++)
        for (let nx = x - 1; nx <= x + 1; nx++)
          if (nx >= 0 && ny >= 0 && nx < width && ny < height && used[ny * width + nx] === 1) return true;
      return false;
    });
    if (blocked) continue;
    const color = pick(rng, confetti);
    for (const [x, y] of at) {
      used[y * width + x] = 1;
      (cells[y] as string[])[x] = color;
    }
    placed++;
  }
  return { rows: cells.map((r) => r.join("")), stripe, colors: [base, second, ...confetti, blob], shapes: placed };
}
