// 关卡格式 `bead-bus2-level@1` 的唯一读取器（B2-0003）：入库校验、出关落件自检、导出、试玩器都调它。
// 严格读取、一次报全：结构问题全部收集；结构无误再查合法性（D2-01）；两步都无误才重放见证，不赢即拒收。
// D2-01 的其余几条由结构推出，不另查：车的颜色是调色板键且每个键都在画作里出现 ⇒ 车的颜色在画作中出现；底边开放且
// 至少有一颗珠子 ⇒ 至少一颗珠子能走出画作（底行有珠子即可走；底行全空时与它连通的空格区域必与某颗珠子相邻）。
//
// 取舍（实现修订，2A）：B2-0003 §2 写的是 zod `strictObject`，但读取器在 `src/shared`（试玩器也用），按依赖规则
// `shared-pure` 不能引用 zod（也不能引用 SDK），所以结构校验在这里按规则手写；Job 边界上的 zod 合同
// （`src/server/job-schemas.ts`）只管形状，合法性与见证仍以本读取器为准。全游戏调色板由调用方传入（画作块维护）。
import { DOCKS, LEVEL_LIMITS, SEAT_MAX } from "../limits.ts";
import { Board, type CarSpec, EMPTY, type Layout } from "../rules/board.ts";
import { RuleCore } from "../rules/core.ts";

export const LEVEL_FORMAT = "bead-bus2-level@1";

const UINT64_MAX = (1n << 64n) - 1n;

/** 内嵌画作：调色板（单字母键 → `#rrggbb`）与行字符串（`.` 为空格）。 */
export interface LevelArtwork {
  readonly width: number;
  readonly height: number;
  readonly palette: Readonly<Record<string, string>>;
  readonly rows: readonly string[];
}

/** 读进来的关卡（字段与原件一一对应，名字换成驼峰）。 */
export interface Level {
  readonly artwork: LevelArtwork;
  readonly columns: readonly (readonly CarSpec[])[];
  /** uint64 十进制字符串（A4 重排的种子）。 */
  readonly levelSeed: string;
  readonly waitCapacity: number;
  /** 列号序列，长度 = 车数。 */
  readonly witness: readonly number[];
}

/** 一条读取问题：`path` 指到字段（如 `artwork.rows[3]`），`code` 英文，`message` 中文（给人看）。 */
export interface LevelProblem {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

export type LevelRead =
  | { readonly ok: true; readonly level: Level }
  | { readonly ok: false; readonly problems: readonly LevelProblem[] };

/** 规则要用的部分。 */
export const layoutOf = (level: Pick<Level, "artwork" | "columns">): Layout => ({
  width: level.artwork.width,
  height: level.artwork.height,
  rows: level.artwork.rows,
  columns: level.columns,
});

/** 读 JSON 文本：解析失败是一条问题。 */
export function readLevelText(text: string, palette: readonly string[]): LevelRead {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, problems: [{ path: "", code: "LEVEL_JSON_INVALID", message: "内容不是有效的 JSON" }] };
  }
  return readLevel(value, palette);
}

/**
 * 读一个已解析的值。`palette` 是全游戏调色板的 `#rrggbb`（小写）；原件里的颜色必须在其中（B2-0003 §1）。
 */
export function readLevel(value: unknown, palette: readonly string[]): LevelRead {
  const problems: LevelProblem[] = [];
  const level = readStructure(value, new Set(palette), problems);
  if (level === null || problems.length > 0) return { ok: false, problems };
  legality(level, problems);
  if (problems.length > 0) return { ok: false, problems };
  replay(level, problems);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, level };
}

/** 原件的规范 JSON：固定字段顺序、调色板键按字母序，同一关卡同一字节。 */
export function levelJson(level: Level): string {
  const palette = Object.fromEntries(
    Object.keys(level.artwork.palette)
      .sort()
      .map((k) => [k, level.artwork.palette[k]]),
  );
  return JSON.stringify({
    format: LEVEL_FORMAT,
    artwork: { width: level.artwork.width, height: level.artwork.height, palette, rows: level.artwork.rows },
    columns: level.columns.map((column) => column.map((car) => ({ color: car.color, seats: car.seats }))),
    level_seed: level.levelSeed,
    wait_capacity: level.waitCapacity,
    witness: level.witness,
  });
}

/** 关卡的量（B2-0003 §3、B2-0008 §4）：件属性必须与它一致。 */
export interface LevelFacts {
  readonly width: number;
  readonly height: number;
  readonly beads: number;
  readonly colors: number;
  readonly cars: number;
  readonly columns: number;
  readonly max_seats: number;
  /** 平均座位 = 珠子数 ÷ 车数，四舍五入到 2 位小数。 */
  readonly mean_seats: number;
  readonly wait_capacity: number;
}

export function levelFacts(level: Level): LevelFacts {
  const cars = level.columns.flat();
  const beads = level.artwork.rows.join("").replaceAll(EMPTY, "").length;
  return {
    width: level.artwork.width,
    height: level.artwork.height,
    beads,
    colors: Object.keys(level.artwork.palette).length,
    cars: cars.length,
    columns: level.columns.length,
    max_seats: Math.max(...cars.map((c) => c.seats)),
    mean_seats: Math.round((beads / cars.length) * 100) / 100,
    wait_capacity: level.waitCapacity,
  };
}

// ---- 结构 ----------------------------------------------------------------------------------------------------------

type Rec = Readonly<Record<string, unknown>>;

const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
const describe = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "数组" : typeof v);

function keysOf(value: Rec, path: string, required: readonly string[], problems: LevelProblem[]): void {
  const at = (key: string) => (path === "" ? key : `${path}.${key}`);
  for (const key of required)
    if (!(key in value)) problems.push({ path: at(key), code: "FIELD_MISSING", message: `缺少字段 ${at(key)}` });
  for (const key of Object.keys(value))
    if (!required.includes(key))
      problems.push({ path: at(key), code: "FIELD_UNKNOWN", message: `未知字段 ${at(key)}` });
}

function intIn(value: unknown, path: string, min: number, max: number, problems: LevelProblem[]): number | null {
  if (!isInt(value)) {
    problems.push({ path, code: "TYPE_INVALID", message: `${path} 应为整数，实际是 ${describe(value)}` });
    return null;
  }
  if (value < min || value > max) {
    problems.push({ path, code: "OUT_OF_RANGE", message: `${path} 应在 ${min}–${max} 之间，实际是 ${value}` });
    return null;
  }
  return value;
}

function readStructure(value: unknown, globalPalette: ReadonlySet<string>, problems: LevelProblem[]): Level | null {
  if (!isRecord(value)) {
    problems.push({ path: "", code: "TYPE_INVALID", message: `关卡应为对象，实际是 ${describe(value)}` });
    return null;
  }
  keysOf(value, "", ["format", "artwork", "columns", "level_seed", "wait_capacity", "witness"], problems);
  if ("format" in value && value.format !== LEVEL_FORMAT)
    problems.push({ path: "format", code: "FORMAT_UNKNOWN", message: `format 应为 ${LEVEL_FORMAT}` });
  const artwork = "artwork" in value ? readArtwork(value.artwork, globalPalette, problems) : null;
  // 车的颜色按原件里的调色板键核对，即使画作别处有问题也照查（一次报全）。
  const rawArtwork = value.artwork;
  const paletteKeys =
    isRecord(rawArtwork) && isRecord(rawArtwork.palette) ? new Set(Object.keys(rawArtwork.palette)) : null;
  const columns = "columns" in value ? readColumns(value.columns, paletteKeys, problems) : null;
  let levelSeed: string | null = null;
  if ("level_seed" in value) {
    const seed = value.level_seed;
    if (typeof seed !== "string" || !/^(0|[1-9][0-9]{0,19})$/.test(seed) || BigInt(seed) > UINT64_MAX)
      problems.push({ path: "level_seed", code: "TYPE_INVALID", message: "level_seed 应为 uint64 十进制字符串" });
    else levelSeed = seed;
  }
  const waitCapacity =
    "wait_capacity" in value
      ? intIn(
          value.wait_capacity,
          "wait_capacity",
          LEVEL_LIMITS.waitCapacity.min,
          LEVEL_LIMITS.waitCapacity.max,
          problems,
        )
      : null;
  let witness: number[] | null = null;
  if ("witness" in value) {
    const raw = value.witness;
    if (!Array.isArray(raw))
      problems.push({ path: "witness", code: "TYPE_INVALID", message: `witness 应为数组，实际是 ${describe(raw)}` });
    else {
      const read = raw.map((v, i) => intIn(v, `witness[${i}]`, 0, LEVEL_LIMITS.columns.max - 1, problems));
      if (read.every((v) => v !== null)) witness = read as number[];
    }
  }
  if (artwork === null || columns === null || levelSeed === null || waitCapacity === null || witness === null)
    return null;
  return { artwork, columns, levelSeed, waitCapacity, witness };
}

function readArtwork(
  value: unknown,
  globalPalette: ReadonlySet<string>,
  problems: LevelProblem[],
): LevelArtwork | null {
  if (!isRecord(value)) {
    problems.push({ path: "artwork", code: "TYPE_INVALID", message: `artwork 应为对象，实际是 ${describe(value)}` });
    return null;
  }
  const before = problems.length;
  keysOf(value, "artwork", ["width", "height", "palette", "rows"], problems);
  const { side } = LEVEL_LIMITS;
  const width = "width" in value ? intIn(value.width, "artwork.width", side.min, side.max, problems) : null;
  const height = "height" in value ? intIn(value.height, "artwork.height", side.min, side.max, problems) : null;
  let palette: Record<string, string> | null = null;
  if ("palette" in value) {
    const raw = value.palette;
    if (!isRecord(raw))
      problems.push({ path: "artwork.palette", code: "TYPE_INVALID", message: "artwork.palette 应为对象" });
    else {
      palette = {};
      const seen = new Map<string, string>();
      if (Object.keys(raw).length === 0)
        problems.push({ path: "artwork.palette", code: "PALETTE_EMPTY", message: "调色板至少要有 1 种颜色" });
      for (const [key, hex] of Object.entries(raw)) {
        const path = `artwork.palette.${key}`;
        if (!/^[a-z]$/.test(key))
          problems.push({ path, code: "PALETTE_KEY_INVALID", message: `调色板键 ${key} 应为单个小写字母` });
        if (typeof hex !== "string" || !/^#[0-9a-f]{6}$/.test(hex)) {
          problems.push({ path, code: "TYPE_INVALID", message: `${path} 应为 #rrggbb（小写）` });
          continue;
        }
        if (!globalPalette.has(hex))
          problems.push({ path, code: "PALETTE_COLOR_UNKNOWN", message: `颜色 ${hex} 不在全游戏调色板中` });
        const other = seen.get(hex);
        if (other !== undefined)
          problems.push({
            path,
            code: "PALETTE_COLOR_DUPLICATE",
            message: `键 ${key} 与 ${other} 用了同一颜色 ${hex}`,
          });
        seen.set(hex, key);
        palette[key] = hex;
      }
    }
  }
  let rows: string[] | null = null;
  if ("rows" in value) {
    const raw = value.rows;
    if (!Array.isArray(raw))
      problems.push({ path: "artwork.rows", code: "TYPE_INVALID", message: "artwork.rows 应为字符串数组" });
    else {
      if (height !== null && raw.length !== height)
        problems.push({
          path: "artwork.rows",
          code: "ROWS_COUNT",
          message: `artwork.rows 有 ${raw.length} 行，应为 height = ${height} 行`,
        });
      const used = new Set<string>();
      raw.forEach((row, r) => {
        const path = `artwork.rows[${r}]`;
        if (typeof row !== "string") {
          problems.push({ path, code: "TYPE_INVALID", message: `${path} 应为字符串` });
          return;
        }
        if (width !== null && row.length !== width)
          problems.push({ path, code: "ROW_LENGTH", message: `${path} 长 ${row.length}，应为 width = ${width}` });
        const unknown = new Set<string>();
        for (const ch of row) {
          if (ch === EMPTY) continue;
          if (palette !== null && !(ch in palette)) unknown.add(ch);
          else used.add(ch);
        }
        for (const ch of unknown)
          problems.push({ path, code: "COLOR_UNKNOWN", message: `${path} 里的字符 ${ch} 不是调色板的键` });
      });
      if (palette !== null)
        for (const key of Object.keys(palette))
          if (!used.has(key))
            problems.push({
              path: `artwork.palette.${key}`,
              code: "PALETTE_KEY_UNUSED",
              message: `调色板键 ${key} 在画作里没有出现`,
            });
      rows = raw.filter((row): row is string => typeof row === "string");
    }
  }
  if (problems.length > before || width === null || height === null || palette === null || rows === null) return null;
  return { width, height, palette, rows };
}

function readColumns(
  value: unknown,
  paletteKeys: ReadonlySet<string> | null,
  problems: LevelProblem[],
): CarSpec[][] | null {
  if (!Array.isArray(value)) {
    problems.push({ path: "columns", code: "TYPE_INVALID", message: `columns 应为数组，实际是 ${describe(value)}` });
    return null;
  }
  const before = problems.length;
  const { columns: limit } = LEVEL_LIMITS;
  if (value.length < limit.min || value.length > limit.max)
    problems.push({
      path: "columns",
      code: "OUT_OF_RANGE",
      message: `列数应在 ${limit.min}–${limit.max} 之间，实际是 ${value.length}`,
    });
  const columns = value.map((column, k): CarSpec[] => {
    const path = `columns[${k}]`;
    if (!Array.isArray(column)) {
      problems.push({ path, code: "TYPE_INVALID", message: `${path} 应为数组` });
      return [];
    }
    if (column.length === 0) problems.push({ path, code: "COLUMN_EMPTY", message: `第 ${k + 1} 列没有车` });
    return column.flatMap((car, i): CarSpec[] => {
      const at = `${path}[${i}]`;
      if (!isRecord(car)) {
        problems.push({ path: at, code: "TYPE_INVALID", message: `${at} 应为对象` });
        return [];
      }
      keysOf(car, at, ["color", "seats"], problems);
      const seats = "seats" in car ? intIn(car.seats, `${at}.seats`, 1, SEAT_MAX, problems) : null;
      const color = car.color;
      if ("color" in car) {
        if (typeof color !== "string" || !/^[a-z]$/.test(color))
          problems.push({ path: `${at}.color`, code: "TYPE_INVALID", message: `${at}.color 应为单个小写字母` });
        else if (paletteKeys !== null && !paletteKeys.has(color))
          problems.push({
            path: `${at}.color`,
            code: "COLOR_UNKNOWN",
            message: `${at}.color = ${color} 不是调色板的键`,
          });
      }
      return typeof color === "string" && seats !== null ? [{ color, seats }] : [];
    });
  });
  return problems.length > before ? null : columns;
}

// ---- 合法性（D2-01） ------------------------------------------------------------------------------------------------

function legality(level: Level, problems: LevelProblem[]): void {
  const beads = new Map<string, number>();
  for (const ch of level.artwork.rows.join("")) if (ch !== EMPTY) beads.set(ch, (beads.get(ch) ?? 0) + 1);
  const seats = new Map<string, number>();
  for (const car of level.columns.flat()) seats.set(car.color, (seats.get(car.color) ?? 0) + car.seats);
  for (const key of Object.keys(level.artwork.palette).sort()) {
    const b = beads.get(key) ?? 0;
    const s = seats.get(key) ?? 0;
    if (b !== s)
      problems.push({
        path: `artwork.palette.${key}`,
        code: "BEADS_SEATS_MISMATCH",
        message: `颜色 ${key}：珠子 ${b} 颗，座位合计 ${s}（差 ${s - b}）`,
      });
  }
  const cars = level.columns.reduce((sum, column) => sum + column.length, 0);
  if (level.witness.length !== cars)
    problems.push({
      path: "witness",
      code: "WITNESS_LENGTH",
      message: `见证有 ${level.witness.length} 步，应等于车数 ${cars}`,
    });
  level.witness.forEach((col, i) => {
    if (col >= level.columns.length)
      problems.push({
        path: `witness[${i}]`,
        code: "WITNESS_COLUMN",
        message: `见证第 ${i + 1} 步点第 ${col + 1} 列，关卡只有 ${level.columns.length} 列`,
      });
  });
}

// ---- 见证重放（5 个车位、等待上限、归还即时、不用道具） ----------------------------------------------------------

function replay(level: Level, problems: LevelProblem[]): void {
  const core = new RuleCore(Board.of(layoutOf(level)), { docks: DOCKS, waitCapacity: level.waitCapacity });
  let s = core.initial();
  for (let i = 0; i < level.witness.length; i++) {
    const col = level.witness[i] as number;
    const path = `witness[${i}]`;
    if (core.remaining(s, 0, col) === 0) {
      problems.push({ path, code: "WITNESS_COLUMN_EMPTY", message: `见证第 ${i + 1} 步：第 ${col + 1} 列已经没有车` });
      return;
    }
    // 等待车每步后 ≤ 上限 ≤ 4 < 5 个车位，所以拒绝只可能是超上限。
    const next = core.dispatch(s, col);
    if (next === null) {
      problems.push({
        path,
        code: "WITNESS_WAIT_CAPACITY",
        message: `见证第 ${i + 1} 步：发车后等待车会超过上限 ${level.waitCapacity}`,
      });
      return;
    }
    s = next;
  }
  // 守恒成立且全部车都被接受发出时必胜（总有一颗珠子够得着，且它的颜色还有空座的等待车）；不胜是结算核心的缺陷。
  if (!core.isWin(s, 0)) throw new Error("witness replay: every car was dispatched but the level is not won");
}
