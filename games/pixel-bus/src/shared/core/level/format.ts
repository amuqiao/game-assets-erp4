// 关卡格式 `pixel-bus-level@2` 的唯一读取器（B2-0003）：入库校验、出关落件自检、导出、试玩器都调它。
// 严格读取、一次报全：结构问题全部收集；结构无误再查合法性（D2-01 + 机制 H1）；两步都无误才重放见证，不赢即拒收——
// 可读即可解。只认 `@2`（R34：不读 `@1`）。
// D2-01 的其余几条由结构推出，不另查：车的颜色是调色板键且每个键都在画作里出现 ⇒ 车的颜色在画作中出现；底边开放且
// 至少有一颗珠子 ⇒ 至少一颗珠子能走出画作。
//
// 机制字段（冰冻、双车、神秘、隧道）的读取与静态合法性在这里做全（B2-0003 §2 第 2–3 步），重放按 P2 结算规则走，
// 拒绝原因见 `refusalOf`。
// 发布关卡 `pixel-bus-published-level@2`（导出给游戏的每关文件，B2-0013）也在这里读：同一套结构与合法性检查，
// 没有见证所以不重放；游戏客户端同步本文件后用 `readPublishedLevel` 严格读取。
//
// 取舍（v1 实现修订沿用）：读取器在 `src/shared`（试玩器也用），按依赖规则 `shared-pure` 不能引用 zod，结构校验
// 在这里按规则手写；Job 边界上的 zod 合同只管形状，合法性与见证仍以本读取器为准。全游戏调色板由调用方传入。
import { DOCKS, LEVEL_LIMITS } from "../limits.ts";
import { PALETTE_KEY_PATTERN } from "../palette.ts";
import { Board, type CarSpec, EMPTY, type Layout } from "../rules/board.ts";
import { RuleCore } from "../rules/core.ts";
import { MECHANISM_KINDS, mechanismOf, pairCycle, pairsOf, tunnelRange } from "../rules/mechanisms.ts";

export const LEVEL_FORMAT = "pixel-bus-level@2";
export const PUBLISHED_LEVEL_FORMAT = "pixel-bus-published-level@2";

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
  /** 发车组的列号序列（双车写任一辆所在的列），长度 = 车数 − 双车对数。 */
  readonly witness: readonly number[];
}

/** 发布关卡：玩家能拿到的全部关卡数据（没有见证）；`id` 是册内序号，从 1 起。 */
export interface PublishedLevel {
  readonly id: number;
  readonly artwork: LevelArtwork;
  readonly columns: readonly (readonly CarSpec[])[];
  readonly levelSeed: string;
}

export type PublishedLevelRead =
  | { readonly ok: true; readonly level: PublishedLevel }
  | { readonly ok: false; readonly problems: readonly LevelProblem[] };

/** 一条读取问题：`path` 指到字段（如 `artwork.rows[3]`），`code` 英文，`message` 中文（给人看）。 */
export interface LevelProblem {
  readonly path: string;
  readonly code: string;
  readonly message: string;
  /** 见证重放被拒时的原因（`WITNESS_NOT_DISPATCHABLE`）。 */
  readonly detail?: string;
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

/**
 * 读发布关卡（已解析的值）：结构与合法性同原件，没有见证、不重放（可解由导出时的原件保证）。
 */
export function readPublishedLevel(value: unknown, palette: readonly string[]): PublishedLevelRead {
  const problems: LevelProblem[] = [];
  const read = readStructure(value, new Set(palette), problems, "published");
  if (read === null || problems.length > 0) return { ok: false, problems };
  legality(read, problems, false);
  if (problems.length > 0) return { ok: false, problems };
  const { artwork, columns, levelSeed } = read;
  return { ok: true, level: { id: read.id, artwork, columns, levelSeed } };
}

/** 发布关卡的规范内容（不含 `format`）：键序固定、调色板键按字母序；指纹与查重都按它算。 */
export function publishedLevelBody(level: Omit<Level, "witness">): {
  artwork: LevelArtwork;
  columns: Record<string, unknown>[][];
  level_seed: string;
} {
  return {
    artwork: canonicalArtwork(level.artwork),
    columns: level.columns.map((column) => column.map(carJson)),
    level_seed: level.levelSeed,
  };
}

const canonicalArtwork = (artwork: LevelArtwork): LevelArtwork => ({
  width: artwork.width,
  height: artwork.height,
  palette: Object.fromEntries(
    Object.keys(artwork.palette)
      .sort()
      .map((k) => [k, artwork.palette[k] as string]),
  ),
  rows: artwork.rows,
});

/** 原件的规范 JSON：固定字段顺序、调色板键按字母序，同一关卡同一字节。 */
export function levelJson(level: Level): string {
  return JSON.stringify({ format: LEVEL_FORMAT, ...publishedLevelBody(level), witness: level.witness });
}

/** 车的规范 JSON：`color`、`seats`，再接至多一个机制字段。 */
function carJson(car: CarSpec): Record<string, unknown> {
  const kind = mechanismOf(car);
  return kind === null
    ? { color: car.color, seats: car.seats }
    : { color: car.color, seats: car.seats, [kind]: car[kind] };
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

function readStructure(
  value: unknown,
  globalPalette: ReadonlySet<string>,
  problems: LevelProblem[],
  shape: "published",
): (Level & { readonly id: number }) | null;
function readStructure(
  value: unknown,
  globalPalette: ReadonlySet<string>,
  problems: LevelProblem[],
  shape?: "level",
): Level | null;
/** 原件与发布关卡共用：原件有 `witness`，发布关卡有 `id`、没有见证（读出时见证为空）。 */
function readStructure(
  value: unknown,
  globalPalette: ReadonlySet<string>,
  problems: LevelProblem[],
  shape: "level" | "published" = "level",
): (Level & { readonly id?: number }) | null {
  if (!isRecord(value)) {
    problems.push({ path: "", code: "TYPE_INVALID", message: `关卡应为对象，实际是 ${describe(value)}` });
    return null;
  }
  const published = shape === "published";
  const format = published ? PUBLISHED_LEVEL_FORMAT : LEVEL_FORMAT;
  keysOf(
    value,
    "",
    published
      ? ["format", "id", "artwork", "columns", "level_seed"]
      : ["format", "artwork", "columns", "level_seed", "witness"],
    problems,
  );
  if ("format" in value && value.format !== format)
    problems.push({ path: "format", code: "FORMAT_UNKNOWN", message: `format 应为 ${format}` });
  const id = published && "id" in value ? intIn(value.id, "id", 1, Number.MAX_SAFE_INTEGER, problems) : null;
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
  if (artwork === null || columns === null || levelSeed === null) return null;
  if (published) return id === null ? null : { id, artwork, columns, levelSeed, witness: [] };
  return witness === null ? null : { artwork, columns, levelSeed, witness };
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
        if (!PALETTE_KEY_PATTERN.test(key))
          problems.push({ path, code: "PALETTE_KEY_INVALID", message: `调色板键 ${key} 应为单个字母（a–z、A–Y）` });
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
    return column.flatMap((car, i): CarSpec[] => readCar(car, `${path}[${i}]`, paletteKeys, problems));
  });
  if (problems.length > before) return null;
  pairLabels(columns, problems);
  return problems.length > before ? null : columns;
}

const CAR_KEYS = ["color", "seats", ...MECHANISM_KINDS] as const;

function readCar(
  car: unknown,
  at: string,
  paletteKeys: ReadonlySet<string> | null,
  problems: LevelProblem[],
): CarSpec[] {
  if (!isRecord(car)) {
    problems.push({ path: at, code: "TYPE_INVALID", message: `${at} 应为对象` });
    return [];
  }
  const before = problems.length;
  for (const key of ["color", "seats"])
    if (!(key in car)) problems.push({ path: `${at}.${key}`, code: "FIELD_MISSING", message: `缺少字段 ${at}.${key}` });
  for (const key of Object.keys(car))
    if (!(CAR_KEYS as readonly string[]).includes(key))
      problems.push({ path: `${at}.${key}`, code: "FIELD_UNKNOWN", message: `未知字段 ${at}.${key}` });
  const seats =
    "seats" in car ? intIn(car.seats, `${at}.seats`, LEVEL_LIMITS.seats.min, LEVEL_LIMITS.seats.max, problems) : null;
  const color = car.color;
  if ("color" in car) {
    if (typeof color !== "string" || !PALETTE_KEY_PATTERN.test(color))
      problems.push({ path: `${at}.color`, code: "TYPE_INVALID", message: `${at}.color 应为单个字母（a–z、A–Y）` });
    else if (paletteKeys !== null && !paletteKeys.has(color))
      problems.push({ path: `${at}.color`, code: "COLOR_UNKNOWN", message: `${at}.color = ${color} 不是调色板的键` });
  }
  const present = MECHANISM_KINDS.filter((kind) => kind in car);
  if (present.length > 1)
    problems.push({
      path: at,
      code: "MECHANISM_MULTIPLE",
      message: `${at} 有 ${present.length} 个机制字段（${present.join("、")}），一辆车至多一个`,
    });
  const spec: { color: string; seats: number; freeze?: number; pair?: string; mystery?: true; tunnel?: number } = {
    color: typeof color === "string" ? color : "",
    seats: seats ?? 0,
  };
  if ("freeze" in car) {
    const f = intIn(car.freeze, `${at}.freeze`, 1, Number.MAX_SAFE_INTEGER, problems);
    if (f !== null) spec.freeze = f;
  }
  if ("pair" in car) {
    if (typeof car.pair !== "string" || !/^[a-z]$/.test(car.pair))
      problems.push({ path: `${at}.pair`, code: "TYPE_INVALID", message: `${at}.pair 应为单个小写字母标签` });
    else spec.pair = car.pair;
  }
  if ("mystery" in car) {
    if (car.mystery !== true)
      problems.push({ path: `${at}.mystery`, code: "TYPE_INVALID", message: `${at}.mystery 只能为 true` });
    else spec.mystery = true;
  }
  if ("tunnel" in car) {
    const t = intIn(car.tunnel, `${at}.tunnel`, 1, Number.MAX_SAFE_INTEGER, problems);
    if (t !== null) spec.tunnel = t;
  }
  return problems.length > before ? [] : [spec];
}

/** 双车标签恰好两辆（B2-0003 §2 第 2 步）。 */
function pairLabels(columns: readonly (readonly CarSpec[])[], problems: LevelProblem[]): void {
  for (const pair of pairsOf(columns))
    if (pair.cars.length !== 2)
      problems.push({
        path: `columns[${(pair.cars[0] as { col: number }).col}][${(pair.cars[0] as { index: number }).index}].pair`,
        code: "PAIR_LABEL",
        message: `双车标签 ${pair.label} 有 ${pair.cars.length} 辆车，应恰好 2 辆`,
      });
}

// ---- 合法性（D2-01 + 机制 H1，B2-0003 §2 第 3 步） --------------------------------------------------------------

/** `withWitness` 为假时（发布关卡）不查见证。 */
function legality(level: Level, problems: LevelProblem[], withWitness = true): void {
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
  const pairs = pairsOf(level.columns);
  for (const pair of pairs) {
    const [a, b] = pair.cars as [{ col: number; index: number }, { col: number; index: number }];
    if (Math.abs(a.col - b.col) !== 1)
      problems.push({
        path: `columns[${b.col}][${b.index}].pair`,
        code: "PAIR_NOT_ADJACENT",
        message: `双车 ${pair.label} 在第 ${a.col + 1} 列与第 ${b.col + 1} 列，应在相邻两列`,
      });
  }
  const cycle = pairCycle(level.columns);
  if (cycle.length > 0)
    problems.push({
      path: "columns",
      code: "PAIR_CYCLE",
      message: `双车依赖成环（${cycle.join("、")}）：同列前后次序让它们互相等待，永远发不出`,
    });
  level.columns.forEach((column, col) => {
    column.forEach((car, index) => {
      if (car.tunnel === undefined) return;
      const range = tunnelRange(index, column.length);
      if (range === null || car.tunnel < range.min || car.tunnel > range.max) {
        problems.push({
          path: `columns[${col}][${index}].tunnel`,
          code: "TUNNEL_RANGE",
          message:
            range === null
              ? index === 0
                ? `隧道车不能在第一排（第 ${col + 1} 列第 1 辆）`
                : `隧道车后面没有车可遮（第 ${col + 1} 列第 ${index + 1} 辆是最后一辆）`
              : `隧道数字 ${car.tunnel} 应在 ${range.min}–${range.max} 之间（它前面有 ${index} 辆车、本列共 ${column.length} 辆）`,
        });
        return;
      }
      // 遮挡区间内（它之后的 T − 1 辆）的车不带机制（P2-2）：被遮的车没有门槛，同列隧道也就不重叠。
      for (let i = index + 1; i < index + car.tunnel; i++) {
        const kind = mechanismOf(column[i] as CarSpec);
        if (kind !== null)
          problems.push({
            path: `columns[${col}][${i}].${kind}`,
            code: "TUNNEL_COVERS_MECHANISM",
            message: `第 ${col + 1} 列第 ${i + 1} 辆车在隧道遮挡范围内（第 ${index + 1}–${index + car.tunnel} 辆），不能带机制`,
          });
      }
    });
  });
  if (!withWitness) return;
  const cars = level.columns.reduce((sum, column) => sum + column.length, 0);
  const groups = cars - pairs.length;
  if (level.witness.length !== groups)
    problems.push({
      path: "witness",
      code: "WITNESS_LENGTH",
      message: `见证有 ${level.witness.length} 步，应等于发车组数 ${groups}（${cars} 辆车、${pairs.length} 对双车）`,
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

/** 见证某步发不出的原因（按「列空 → 冰冻 → 双车 → 车位」的次序取第一条）。 */
function refusalOf(core: RuleCore, s: Uint8Array, col: number): { reason: string; why: string } {
  const ptr = core.pointer(s, 0, col);
  if (core.remaining(s, 0, col) === 0) return { reason: "COLUMN_EMPTY", why: "已经没有车" };
  const freeze = core.freezeAt(col, ptr);
  const dispatched = core.dispatched(s, 0);
  if (freeze > dispatched)
    return { reason: "FROZEN", why: `队首冰冻车还要发 ${freeze - dispatched} 辆才解冻（已发 ${dispatched} 辆）` };
  const partner = core.pairColAt(col, ptr);
  if (partner >= 0 && core.pointer(s, 0, partner) !== core.pairIndexAt(col, ptr))
    return { reason: "PAIR_NOT_READY", why: `队首双车的另一辆不在第 ${partner + 1} 列队首` };
  return {
    reason: "NO_DOCK",
    why: `空车位不够（${DOCKS} 个车位停着 ${core.waitingCount(s, 0)} 辆未坐满的车，${partner >= 0 ? "双车要 2 个" : "要 1 个"}）`,
  };
}

// ---- 见证重放（5 个车位、归还即时、不用道具，B2-0003 §2 第 5 步） ---------------------------------------------

function replay(level: Level, problems: LevelProblem[]): void {
  const core = new RuleCore(Board.of(layoutOf(level)), { docks: DOCKS });
  let s = core.initial();
  for (let i = 0; i < level.witness.length; i++) {
    const col = level.witness[i] as number;
    const next = core.dispatch(s, col);
    if (next === null) {
      const { reason, why } = refusalOf(core, s, col);
      problems.push({
        path: `witness[${i}]`,
        code: "WITNESS_NOT_DISPATCHABLE",
        message: `见证第 ${i + 1} 步：第 ${col + 1} 列${why}`,
        detail: reason,
      });
      return;
    }
    s = next;
  }
  // 守恒成立且全部车都被接受发出时必胜；不胜是结算核心的缺陷。
  if (!core.isWin(s, 0)) throw new Error("witness replay: every car was dispatched but the level is not won");
}
