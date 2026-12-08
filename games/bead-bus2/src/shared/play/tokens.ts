// 令牌（B2-0018 §4–§6）：时长方案、舞台版面、主题（槽参数与界面颜色）的类型，以及手写的严格读取器。
// 读取器严格：缺字段、未知字段、非法值（负数、非整数、类型不对）都抛错，不补默认值。手写、不引 zod：`src/shared` 只能引用自身，
// Unity 端也用不了 zod；做法同 `level/format.ts`。时长单位是 tick（60 tps），几何单位是参考像素（390×844），按原值存储。
import type { Rect, StageLayout } from "./stage.ts";
import type { TimingPlan } from "./timing.ts";

/** 缓动只用这几条标准曲线名。 */
export const EASE_NAMES = ["linear", "ease-out", "ease-in", "ease-in-out", "back-out", "bounce-out", "sine"] as const;
export type EaseName = (typeof EASE_NAMES)[number];

/** 动画槽（§4）：只负责装饰，位移读快照。 */
export const SLOT_IDS = [
  "car.lift",
  "car.trail",
  "car.doors",
  "car.full",
  "dock.tick_linger",
  "dock.warn",
  "car.reject",
  "badge.bump",
  "freeze.crack",
  "freeze.shatter",
  "pair.link",
  "reveal",
  "tunnel.open",
  "bead.pop",
  "pick.mode",
  "tool.deny",
  "sixth.open",
  "popup",
  "level.win",
  "level.transition",
] as const;
export type SlotId = (typeof SLOT_IDS)[number];

/** 音效槽（§5）：WebAudio 合成的占位音。 */
export const SFX_IDS = [
  "sfx.tap",
  "sfx.drive",
  "sfx.board",
  "sfx.full",
  "sfx.depart",
  "sfx.reject",
  "sfx.reveal",
  "sfx.pair_link",
  "sfx.counter",
  "sfx.break",
  "sfx.tool",
  "sfx.popup",
  "sfx.end",
] as const;
export type SfxId = (typeof SFX_IDS)[number];

/** 一个动画槽的参数：延迟、时长、缓动，加槽自己的参数 `params`（整数或布尔值）。延迟从触发它的 cue 所在 tick 算起。 */
export interface SlotParams {
  readonly delayTicks: number;
  readonly durTicks: number;
  readonly ease: EaseName;
  readonly params: Readonly<Record<string, number | boolean>>;
}

/** 一个音效槽的参数：开关、增益（dB）、并发上限、优先级。 */
export interface SfxParams {
  readonly enabled: boolean;
  readonly gainDb: number;
  readonly voices: number;
  readonly priority: number;
}

/** 界面颜色（`#RRGGBB`）；车和珠子的颜色直接用画作的颜色。 */
export interface UiColors {
  readonly background: string;
  readonly panel: string;
  readonly dockDash: string;
  readonly warnBright: string;
  readonly warnSoft: string;
  readonly tick: string;
  readonly iceShell: string;
  readonly mysteryBody: string;
  readonly mask: string;
  readonly chain: string;
  readonly chainLit: string;
}

/** 主题：视图读，presenter 与会话不读。 */
export interface Theme {
  readonly slots: Readonly<Record<SlotId, SlotParams>>;
  readonly sfx: Readonly<Record<SfxId, SfxParams>>;
  readonly colors: UiColors;
  /** 柔红的不透明度（0–1）。 */
  readonly warnSoftAlpha: number;
  /** 空位 ≤ 此值时车位框变红。 */
  readonly warnFreeMax: number;
}

// ---- 读取器 -------------------------------------------------------------------------------------------------------

function record(value: unknown, path: string, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`${path}: expected an object`);
  const object = value as Record<string, unknown>;
  for (const key of keys) if (!(key in object)) throw new Error(`${path}: missing field ${key}`);
  for (const key of Object.keys(object)) if (!keys.includes(key)) throw new Error(`${path}: unknown field ${key}`);
  return object;
}

function integer(value: unknown, path: string, min: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min)
    throw new Error(`${path}: expected an integer >= ${min}, got ${JSON.stringify(value)}`);
  return value;
}

/** 非负的有限数（几何与比例）。 */
function nonNegative(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    throw new Error(`${path}: expected a finite number >= 0, got ${JSON.stringify(value)}`);
  return value;
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${path}: expected a boolean, got ${JSON.stringify(value)}`);
  return value;
}

function hex(value: unknown, path: string): string {
  if (typeof value !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(value))
    throw new Error(`${path}: expected a #RRGGBB colour, got ${JSON.stringify(value)}`);
  return value;
}

function list(value: unknown, path: string, length: number): unknown[] {
  if (!Array.isArray(value) || value.length !== length)
    throw new Error(`${path}: expected an array of ${length} items`);
  return value;
}

const TIMING_KEYS = [
  "carSpeed",
  "driveBaseTicks",
  "driveMaxTicks",
  "shiftDelayTicks",
  "beadSpeed",
  "beadStartDelayTicks",
  "endgameBoost",
  "crowdSpread",
  "doorTicks",
  "departTicks",
  "sixthTicks",
] as const;

/** 读时长方案：速度与倍数 ≥ 1 的整数，各时长 ≥ 0 的整数，`driveMaxTicks` 为 null 或 ≥ 1 的整数，`crowdSpread` 为非负数。 */
export function readTimingPlan(value: unknown): TimingPlan {
  const o = record(value, "plan", TIMING_KEYS);
  return {
    carSpeed: integer(o.carSpeed, "plan.carSpeed", 1),
    driveBaseTicks: integer(o.driveBaseTicks, "plan.driveBaseTicks", 0),
    driveMaxTicks: o.driveMaxTicks === null ? null : integer(o.driveMaxTicks, "plan.driveMaxTicks", 1),
    shiftDelayTicks: integer(o.shiftDelayTicks, "plan.shiftDelayTicks", 0),
    beadSpeed: integer(o.beadSpeed, "plan.beadSpeed", 1),
    beadStartDelayTicks: integer(o.beadStartDelayTicks, "plan.beadStartDelayTicks", 0),
    endgameBoost: integer(o.endgameBoost, "plan.endgameBoost", 1),
    crowdSpread: nonNegative(o.crowdSpread, "plan.crowdSpread"),
    doorTicks: integer(o.doorTicks, "plan.doorTicks", 0),
    departTicks: integer(o.departTicks, "plan.departTicks", 1),
    sixthTicks: integer(o.sixthTicks, "plan.sixthTicks", 0),
  };
}

function readRect(value: unknown, path: string): Rect {
  const o = record(value, path, ["x", "y", "w", "h"]);
  return {
    x: nonNegative(o.x, `${path}.x`),
    y: nonNegative(o.y, `${path}.y`),
    w: nonNegative(o.w, `${path}.w`),
    h: nonNegative(o.h, `${path}.h`),
  };
}

const LAYOUT_KEYS = ["art", "hud", "lane", "docks", "carSize", "columns", "rows", "tools", "pickShift"] as const;

/** 读舞台版面：几何是非负的有限数（参考像素，按原值存储），6 个车位、3 个道具按钮，`rows.shown` 是 ≥ 1 的整数。 */
export function readStageLayout(value: unknown): StageLayout {
  const o = record(value, "layout", LAYOUT_KEYS);
  const carSize = record(o.carSize, "layout.carSize", ["w", "h"]);
  const columns = record(o.columns, "layout.columns", ["centreX", "pitch"]);
  const rows = record(o.rows, "layout.rows", ["top", "pitch", "shown"]);
  return {
    art: readRect(o.art, "layout.art"),
    hud: readRect(o.hud, "layout.hud"),
    lane: readRect(o.lane, "layout.lane"),
    docks: list(o.docks, "layout.docks", 6).map((d, i) => readRect(d, `layout.docks[${i}]`)),
    carSize: { w: nonNegative(carSize.w, "layout.carSize.w"), h: nonNegative(carSize.h, "layout.carSize.h") },
    columns: {
      centreX: nonNegative(columns.centreX, "layout.columns.centreX"),
      pitch: nonNegative(columns.pitch, "layout.columns.pitch"),
    },
    rows: {
      top: nonNegative(rows.top, "layout.rows.top"),
      pitch: nonNegative(rows.pitch, "layout.rows.pitch"),
      shown: integer(rows.shown, "layout.rows.shown", 1),
    },
    tools: list(o.tools, "layout.tools", 3).map((t, i) => readRect(t, `layout.tools[${i}]`)),
    pickShift: nonNegative(o.pickShift, "layout.pickShift"),
  };
}

const COLOR_KEYS = [
  "background",
  "panel",
  "dockDash",
  "warnBright",
  "warnSoft",
  "tick",
  "iceShell",
  "mysteryBody",
  "mask",
  "chain",
  "chainLit",
] as const;

function readSlot(value: unknown, path: string): SlotParams {
  const o = record(value, path, ["delayTicks", "durTicks", "ease", "params"]);
  if (typeof o.ease !== "string" || !(EASE_NAMES as readonly string[]).includes(o.ease))
    throw new Error(`${path}.ease: expected one of ${EASE_NAMES.join(", ")}, got ${JSON.stringify(o.ease)}`);
  const raw = o.params;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new Error(`${path}.params: expected an object`);
  const params: Record<string, number | boolean> = {};
  for (const [key, item] of Object.entries(raw)) {
    if (typeof item === "boolean") params[key] = item;
    else params[key] = integer(item, `${path}.params.${key}`, 0);
  }
  return {
    delayTicks: integer(o.delayTicks, `${path}.delayTicks`, 0),
    durTicks: integer(o.durTicks, `${path}.durTicks`, 0),
    ease: o.ease as EaseName,
    params,
  };
}

function readSfx(value: unknown, path: string): SfxParams {
  const o = record(value, path, ["enabled", "gainDb", "voices", "priority"]);
  if (typeof o.gainDb !== "number" || !Number.isFinite(o.gainDb) || o.gainDb > 0)
    throw new Error(`${path}.gainDb: expected a finite number <= 0, got ${JSON.stringify(o.gainDb)}`);
  return {
    enabled: boolean(o.enabled, `${path}.enabled`),
    gainDb: o.gainDb,
    voices: integer(o.voices, `${path}.voices`, 1),
    priority: integer(o.priority, `${path}.priority`, 0),
  };
}

/** 读主题：`slots` / `sfx` 的键集合必须恰好等于 `SLOT_IDS` / `SFX_IDS`。 */
export function readTheme(value: unknown): Theme {
  const o = record(value, "theme", ["slots", "sfx", "colors", "warnSoftAlpha", "warnFreeMax"]);
  const slots = record(o.slots, "theme.slots", SLOT_IDS);
  const sfx = record(o.sfx, "theme.sfx", SFX_IDS);
  const colors = record(o.colors, "theme.colors", COLOR_KEYS);
  const alpha = nonNegative(o.warnSoftAlpha, "theme.warnSoftAlpha");
  if (alpha > 1) throw new Error(`theme.warnSoftAlpha: expected a number in [0, 1], got ${alpha}`);
  return {
    slots: Object.fromEntries(SLOT_IDS.map((id) => [id, readSlot(slots[id], `theme.slots.${id}`)])) as Record<
      SlotId,
      SlotParams
    >,
    sfx: Object.fromEntries(SFX_IDS.map((id) => [id, readSfx(sfx[id], `theme.sfx.${id}`)])) as Record<SfxId, SfxParams>,
    colors: Object.fromEntries(
      COLOR_KEYS.map((key) => [key, hex(colors[key], `theme.colors.${key}`)]),
    ) as unknown as UiColors,
    warnSoftAlpha: alpha,
    warnFreeMax: integer(o.warnFreeMax, "theme.warnFreeMax", 0),
  };
}
