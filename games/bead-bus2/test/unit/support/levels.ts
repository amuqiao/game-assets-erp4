// 测试用的关卡写法与小工具：行字符串（`.` 为空格）+ 每列的车 `<颜色><座位>[机制]`（如 "r2"），车 id 为「列号-序号」。
// 机制后缀：`f<n>` 冰冻、`p<标签>` 双车、`?` 神秘、`t<n>` 隧道（如 "y2f2"、"r1px"、"r2?"、"g2t3"）。
import {
  Board,
  type CarSpec,
  type Layout,
  type Level,
  pairCycle,
  RuleCore,
  Session,
  type SessionLevel,
  SplitMix64,
} from "../../../src/shared/index.ts";

export function cars(tokens: readonly string[]): CarSpec[] {
  return tokens.map((t) => {
    const m = /^([a-z])(\d+)(?:f(\d+)|p([a-z])|(\?)|t(\d+))?$/.exec(t);
    if (m === null) throw new Error(`bad car token ${t}`);
    const car = { color: m[1] as string, seats: Number(m[2]) };
    if (m[3] !== undefined) return { ...car, freeze: Number(m[3]) };
    if (m[4] !== undefined) return { ...car, pair: m[4] };
    if (m[5] !== undefined) return { ...car, mystery: true as const };
    if (m[6] !== undefined) return { ...car, tunnel: Number(m[6]) };
    return car;
  });
}

export interface TestLevel extends SessionLevel {
  readonly artwork: { readonly width: number; readonly height: number; readonly rows: readonly string[] };
}

export function level(rows: readonly string[], columns: readonly (readonly string[])[], levelSeed = "1"): TestLevel {
  return {
    artwork: { width: (rows[0] as string).length, height: rows.length, rows },
    columns: columns.map(cars),
    levelSeed,
  };
}

export const layout = (lv: TestLevel): Layout => ({
  width: lv.artwork.width,
  height: lv.artwork.height,
  rows: lv.artwork.rows,
  columns: lv.columns,
});

/** 见证口径的核心：默认 5 个车位；车位压力按 D 个车位。 */
export const coreOf = (lv: TestLevel, docks = 5): RuleCore => new RuleCore(Board.of(layout(lv)), { docks });

/** 开局会话，全部归还即时。 */
export function start(lv: TestLevel, inventory = { pick: 1, shuffle: 1 }): Session {
  const s = new Session(lv, inventory);
  s.settleAll();
  return s;
}

/** 点车并让全部归还生效。 */
export function tap(s: Session, id: string): string {
  const r = s.tapCar(id);
  s.settleAll();
  return r;
}

export const locksOf = (s: Session): string[] => s.locks.map((l) => `${l.carId}@${l.r},${l.c}`);

/** 一个调色板（测试关卡格式用）：a–z 各一个不同的颜色。 */
export const TEST_PALETTE: readonly string[] = Array.from(
  { length: 26 },
  (_, i) => `#${(0x101010 + i * 0x050403).toString(16).padStart(6, "0")}`,
);

/** 测试关卡 → 关卡格式的值（调色板键取行里出现的颜色）。 */
export function levelValue(lv: TestLevel, witness: readonly number[]): Record<string, unknown> {
  const keys = [...new Set(lv.artwork.rows.join("").replaceAll(".", ""))].sort();
  return {
    format: "bead-bus2-level@2",
    artwork: {
      width: lv.artwork.width,
      height: lv.artwork.height,
      palette: Object.fromEntries(keys.map((k) => [k, TEST_PALETTE[k.charCodeAt(0) - 97]])),
      rows: lv.artwork.rows,
    },
    columns: lv.columns.map((column) => column.map((c) => ({ ...c }))),
    level_seed: lv.levelSeed,
    witness,
  };
}

export const asLevel = (lv: TestLevel, witness: readonly number[]): Level => ({
  artwork: {
    width: lv.artwork.width,
    height: lv.artwork.height,
    palette: Object.fromEntries(
      [...new Set(lv.artwork.rows.join("").replaceAll(".", ""))]
        .sort()
        .map((k) => [k, TEST_PALETTE[k.charCodeAt(0) - 97] as string]),
    ),
    rows: lv.artwork.rows,
  },
  columns: lv.columns,
  levelSeed: lv.levelSeed,
  witness,
});

/**
 * 随机合法小关（守恒成立）：w×h 的带状画（每一带一种主色，带噪声与空格），每色拆成座位在 [1, maxSeats] 的车，
 * 洗牌后轮流发进 `columns` 列。种子固定，可复现。
 */
export function randomLevel(
  seed: number,
  o: {
    w: [number, number];
    h: [number, number];
    colors: [number, number];
    columns: [number, number];
    maxSeats: number;
    maxCars?: number;
    /** 空格的百分比（默认 15）。 */
    empty?: number;
    /** 每一带最多几行（默认 2）；1 行一带层层交错，更容易出现无解与陷阱。 */
    bandRows?: number;
  },
): TestLevel {
  const rng = new SplitMix64(BigInt(seed));
  const pick = ([lo, hi]: [number, number]) => lo + rng.below(hi - lo + 1);
  for (;;) {
    const w = pick(o.w);
    const h = pick(o.h);
    const nc = pick(o.colors);
    const keys = "abcdefghij".slice(0, nc);
    const band: string[] = [];
    while (band.length < h) {
      const c = keys[rng.below(nc)] as string;
      for (let j = 1 + rng.below(o.bandRows ?? 2); j > 0; j--) band.push(c);
    }
    const rows = Array.from({ length: h }, (_, r) =>
      Array.from({ length: w }, () => {
        const x = rng.below(100);
        const empty = o.empty ?? 15;
        return x < empty
          ? "."
          : x < empty + (100 - empty) * 0.75
            ? (band[r] as string)
            : (keys[rng.below(nc)] as string);
      }).join(""),
    );
    const counts = new Map<string, number>();
    for (const ch of rows.join("")) if (ch !== ".") counts.set(ch, (counts.get(ch) ?? 0) + 1);
    if (counts.size === 0) continue;
    const fleet: CarSpec[] = [];
    for (const [color, b] of [...counts].sort()) {
      let left = b;
      while (left > 0) {
        const s = Math.min(left, 1 + rng.below(o.maxSeats));
        fleet.push({ color, seats: s });
        left -= s;
      }
    }
    if (o.maxCars !== undefined && fleet.length > o.maxCars) continue;
    for (let i = fleet.length - 1; i >= 1; i--) {
      const j = rng.below(i + 1);
      const t = fleet[i] as CarSpec;
      fleet[i] = fleet[j] as CarSpec;
      fleet[j] = t;
    }
    const k = Math.min(pick(o.columns), fleet.length);
    const columns: CarSpec[][] = Array.from({ length: k }, () => []);
    fleet.forEach((c, i) => {
      (columns[i % k] as CarSpec[]).push(c);
    });
    return {
      artwork: { width: w, height: h, rows },
      columns,
      levelSeed: String(seed),
    };
  }
}

/**
 * 给关卡随机撒上机制（每车至多一个）：冰冻（数字 1..车数）、至多两对双车（相邻列、依赖无环）、神秘、每列至多一个隧道
 * （遮挡区间内的车不带机制）。结算只看冰冻与双车；神秘与隧道用来检验它们不改结算。
 */
export function sprinkleMechanisms(lv: TestLevel, seed: number): TestLevel {
  const rng = new SplitMix64(BigInt(seed) ^ 0x9e3779b9n);
  const columns: CarSpec[][] = lv.columns.map((column) =>
    column.map((car) => ({ color: car.color, seats: car.seats })),
  );
  const total = columns.reduce((n, c) => n + c.length, 0);
  const plain = (car: CarSpec) =>
    car.freeze === undefined && car.pair === undefined && car.mystery === undefined && car.tunnel === undefined;
  for (const label of ["x", "y"]) {
    if (columns.length < 2 || rng.below(3) === 0) continue;
    const a = rng.below(columns.length - 1);
    const ca = columns[a] as CarSpec[];
    const cb = columns[a + 1] as CarSpec[];
    const ia = rng.below(ca.length);
    const ib = rng.below(cb.length);
    if (!plain(ca[ia] as CarSpec) || !plain(cb[ib] as CarSpec)) continue;
    ca[ia] = { ...(ca[ia] as CarSpec), pair: label };
    cb[ib] = { ...(cb[ib] as CarSpec), pair: label };
    if (pairCycle(columns).length > 0) {
      ca[ia] = { color: (ca[ia] as CarSpec).color, seats: (ca[ia] as CarSpec).seats };
      cb[ib] = { color: (cb[ib] as CarSpec).color, seats: (cb[ib] as CarSpec).seats };
    }
  }
  for (const column of columns)
    for (let i = 0; i < column.length; i++) {
      const car = column[i] as CarSpec;
      if (!plain(car)) continue;
      const roll = rng.below(10);
      if (roll < 2) column[i] = { ...car, freeze: 1 + rng.below(total) };
      else if (roll < 3) column[i] = { ...car, mystery: true };
    }
  for (const column of columns) {
    if (column.length < 2 || rng.below(2) === 0) continue;
    const p = 1 + rng.below(column.length - 1);
    const t = 1 + rng.below(column.length - p);
    if (column.slice(p, p + t).every(plain)) column[p] = { ...(column[p] as CarSpec), tunnel: t };
  }
  return { ...lv, columns };
}
