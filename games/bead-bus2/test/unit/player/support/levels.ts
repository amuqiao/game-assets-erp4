// 试玩器测试用的关卡：测试关卡（`../../support/levels.ts` 的写法）换上全游戏调色板的真实颜色，求解器给出获胜见证，
// 拼成关卡原件文本，经与工作台同一个读取器读回。这样试玩器拿到的就是入库会接受的关卡。
import {
  Board,
  beadCounts,
  type CarSpec,
  deriveFleet,
  type Level,
  levelJson,
  PALETTE,
  RuleCore,
  readLevelText,
  SplitMix64,
  solve,
} from "../../../../src/shared/index.ts";
import samples from "../../../fixtures/artworks/samples.json" with { type: "json" };
import { layout, randomLevel, type TestLevel } from "../../support/levels.ts";

/** 测试关卡的颜色键 a、b、c… 依次换成这些全游戏调色板键（红、蓝、黄、绿、紫、橙、粉、青、棕、灰）。 */
const KEYS = ["j", "u", "o", "q", "w", "n", "l", "s", "h", "c"];

const PALETTE_HEX = PALETTE.map((c) => c.hex);
const hexOf = (key: string): string => {
  const color = PALETTE.find((c) => c.key === key);
  if (color === undefined) throw new Error(`unknown palette key ${key}`);
  return color.hex;
};

/** 测试关卡 → 关卡原件文本与读回的关卡；无解或求解预算不够为 null。 */
export function levelText(lv: TestLevel): { text: string; level: Level } | null {
  const core = new RuleCore(Board.of(layout(lv)), { docks: 5, waitCapacity: lv.waitCapacity });
  const solved = solve(core, { nodeBudget: 200_000 });
  if (solved.status !== "SOLVED") return null;
  const map = (k: string): string => KEYS[k.charCodeAt(0) - 97] as string;
  const rows = lv.artwork.rows.map((row) => [...row].map((ch) => (ch === "." ? "." : map(ch))).join(""));
  const used = [...new Set(rows.join("").replaceAll(".", ""))].sort();
  const text = levelJson({
    artwork: {
      width: lv.artwork.width,
      height: lv.artwork.height,
      palette: Object.fromEntries(used.map((k) => [k, hexOf(k)])),
      rows,
    },
    columns: lv.columns.map((column) => column.map((car) => ({ color: map(car.color), seats: car.seats }))),
    levelSeed: lv.levelSeed,
    waitCapacity: lv.waitCapacity,
    witness: solved.witness,
  });
  const read = readLevelText(text, PALETTE_HEX);
  if (!read.ok) throw new Error(`fixture does not read: ${read.problems.map((p) => p.message).join("; ")}`);
  return { text, level: read.level };
}

/** 有解的随机小关，按种子顺序取前 `count` 个。 */
export function solvableLevels(
  count: number,
  options: { waitCapacity?: number; columns?: [number, number] } = {},
): Level[] {
  const out: Level[] = [];
  for (let seed = 1; out.length < count; seed++) {
    if (seed > 10_000) throw new Error("not enough solvable random levels");
    const lv = randomLevel(seed, {
      w: [3, 7],
      h: [3, 7],
      colors: [2, 4],
      columns: options.columns ?? [2, 4],
      maxSeats: 4,
      maxCars: 14,
      ...(options.waitCapacity === undefined ? {} : { waitCapacity: options.waitCapacity }),
    });
    const read = levelText(lv);
    if (read !== null) out.push(read.level);
  }
  return out;
}

/**
 * 展示用的关卡（截图与场景测试）：样例画作 `barn-tractor` p2（7×10、4 色、70 颗），10 辆车分 3 列，等待上限 3
 * （本关可用车位 4，锁 4 号车位）。从种子 1 起找第一个有解的排列。
 */
export function showcase(): { text: string; level: Level } {
  const sample = samples.find((s) => s.name === "barn-tractor" && s.row === "p2");
  if (sample === undefined) throw new Error("sample barn-tractor p2 missing");
  const fleet = deriveFleet(beadCounts(sample.rows), 10, { min: 1, max: 12 });
  for (let seed = 1; seed < 500; seed++) {
    const rng = new SplitMix64(BigInt(seed));
    const cars = [...fleet];
    for (let i = cars.length - 1; i >= 1; i--) {
      const j = rng.below(i + 1);
      [cars[i], cars[j]] = [cars[j] as CarSpec, cars[i] as CarSpec];
    }
    const columns: CarSpec[][] = [[], [], []];
    cars.forEach((car, i) => {
      (columns[i % 3] as CarSpec[]).push(car);
    });
    const read = levelText({
      artwork: { width: sample.width, height: sample.height, rows: sample.rows },
      columns,
      levelSeed: String(seed),
      waitCapacity: 3,
    });
    if (read !== null) return read;
  }
  throw new Error("no solvable showcase arrangement");
}
