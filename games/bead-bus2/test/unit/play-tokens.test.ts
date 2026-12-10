// T4 令牌读取器（B2-0018 §9）：缺字段、未知字段、非法值都报错，不补默认值；默认与学习版的方案、版面、主题都能通过。
import { describe, expect, test } from "vitest";
import {
  DEFAULT_LAYOUT,
  DEFAULT_PLAN,
  LEARN_LAYOUT,
  LEARN_PLAN,
  LEARN_THEME,
  readStageLayout,
  readTheme,
  readTimingPlan,
  roundHalfUp,
  SFX_IDS,
  SLOT_IDS,
} from "../../src/shared/index.ts";

const clone = <T>(value: T): Record<string, unknown> => JSON.parse(JSON.stringify(value)) as Record<string, unknown>;

describe("timing plan reader", () => {
  test("the default and the learn plans read back unchanged", () => {
    expect(readTimingPlan(clone(DEFAULT_PLAN))).toEqual(DEFAULT_PLAN);
    expect(readTimingPlan(clone(LEARN_PLAN))).toEqual(LEARN_PLAN);
  });

  test("a missing field, an unknown field and a non-object are errors", () => {
    const { carSpeed: _omitted, ...missing } = clone(DEFAULT_PLAN);
    expect(() => readTimingPlan(missing)).toThrow(/missing field carSpeed/);
    expect(() => readTimingPlan({ ...clone(DEFAULT_PLAN), extra: 1 })).toThrow(/unknown field extra/);
    expect(() => readTimingPlan(null)).toThrow(/expected an object/);
    expect(() => readTimingPlan([])).toThrow(/expected an object/);
  });

  test.each([
    ["carSpeed", 0],
    ["carSpeed", 1.5],
    ["driveBaseTicks", -1],
    ["driveMaxTicks", 0],
    ["driveMaxTicks", "50"],
    ["shiftDelayTicks", -3],
    ["beadStartDelayTicks", 0.5],
    ["endgameBoost", 0],
    ["crowdSpread", -0.1],
    ["crowdSpread", Number.NaN],
    ["doorTicks", -1],
    ["departTicks", 0],
    ["doorTicks", 2.5],
  ])("%s = %j is rejected", (field, value) => {
    expect(() => readTimingPlan({ ...clone(DEFAULT_PLAN), [field]: value })).toThrow(new RegExp(`plan.${field}`));
  });

  test("a null drive cap is the only way to say no cap", () => {
    expect(readTimingPlan({ ...clone(DEFAULT_PLAN), driveMaxTicks: null }).driveMaxTicks).toBeNull();
  });
});

describe("stage layout reader", () => {
  test("the default and the learn layouts read back unchanged", () => {
    expect(readStageLayout(clone(DEFAULT_LAYOUT))).toEqual(DEFAULT_LAYOUT);
    expect(readStageLayout(clone(LEARN_LAYOUT))).toEqual(LEARN_LAYOUT);
  });

  test("missing, unknown and illegal values are errors", () => {
    const { carSize: _omitted, ...missing } = clone(DEFAULT_LAYOUT);
    expect(() => readStageLayout(missing)).toThrow(/missing field carSize/);
    expect(() => readStageLayout({ ...clone(DEFAULT_LAYOUT), extra: 1 })).toThrow(/unknown field extra/);
    expect(() => readStageLayout({ ...clone(DEFAULT_LAYOUT), carSize: { w: -1, h: 1 } })).toThrow(/carSize.w/);
    expect(() => readStageLayout({ ...clone(DEFAULT_LAYOUT), docks: DEFAULT_LAYOUT.docks.slice(1) })).toThrow(/docks/);
    expect(() => readStageLayout({ ...clone(DEFAULT_LAYOUT), tools: [] })).toThrow(/unknown field tools/);
    expect(() => readStageLayout({ ...clone(DEFAULT_LAYOUT), rows: { top: 1, pitch: 1, shown: 0 } })).toThrow(/shown/);
    expect(() => readStageLayout({ ...clone(DEFAULT_LAYOUT), art: { x: 0, y: 0, w: -1, h: 1 } })).toThrow(/art.w/);
    expect(() => readStageLayout({ ...clone(DEFAULT_LAYOUT), art: { x: 0, y: 0, w: 1, h: 1, z: 1 } })).toThrow(
      /unknown field z/,
    );
  });
});

describe("theme reader", () => {
  test("the learn theme reads back unchanged and its keys are exactly the slot and sfx ids", () => {
    expect(readTheme(clone(LEARN_THEME))).toEqual(LEARN_THEME);
    expect(Object.keys(LEARN_THEME.slots).sort()).toEqual([...SLOT_IDS].sort());
    expect(Object.keys(LEARN_THEME.sfx).sort()).toEqual([...SFX_IDS].sort());
    expect(SLOT_IDS).toHaveLength(17);
    expect(SFX_IDS).toHaveLength(11);
  });

  test("a missing slot, an unknown slot, a bad ease, a bad colour and a bad voice count are errors", () => {
    interface Loose {
      slots: Record<string, Record<string, unknown>> & { reveal: Record<string, unknown> };
      sfx: Record<string, Record<string, unknown>> & { "sfx.tap": Record<string, unknown> };
      colors: Record<string, unknown>;
      warnSoftAlpha: unknown;
      warnFreeMax: unknown;
    }
    const theme = (edit: (t: Loose) => void): unknown => {
      const t = clone(LEARN_THEME) as unknown as Loose;
      edit(t);
      return t;
    };
    expect(() => readTheme(theme((t) => delete t.slots["car.lift"]))).toThrow(/missing field car.lift/);
    expect(() => readTheme(theme((t) => (t.slots.extra = t.slots.reveal)))).toThrow(/unknown field extra/);
    expect(() => readTheme(theme((t) => (t.slots.reveal.ease = "wobble")))).toThrow(/ease/);
    expect(() => readTheme(theme((t) => (t.slots.reveal.durTicks = -1)))).toThrow(/durTicks/);
    expect(() => readTheme(theme((t) => (t.slots.reveal.params = { x: 1.5 })))).toThrow(/params.x/);
    expect(() => readTheme(theme((t) => (t.colors.tick = "green")))).toThrow(/colors.tick/);
    expect(() => readTheme(theme((t) => delete t.colors.mask))).toThrow(/missing field mask/);
    expect(() => readTheme(theme((t) => (t.sfx["sfx.tap"].voices = 0)))).toThrow(/voices/);
    expect(() => readTheme(theme((t) => (t.sfx["sfx.tap"].enabled = "yes")))).toThrow(/enabled/);
    expect(() => readTheme(theme((t) => (t.warnSoftAlpha = 2)))).toThrow(/warnSoftAlpha/);
    expect(() => readTheme(theme((t) => (t.warnFreeMax = -1)))).toThrow(/warnFreeMax/);
  });
});

describe("roundHalfUp", () => {
  test("rounds halves up, also for negative offsets, unlike Math.round on negative halves of the other convention", () => {
    expect([0.5, 1.5, 2.4, -0.5, -1.5, -2.5].map(roundHalfUp)).toEqual([1, 2, 2, 0, -1, -2]);
  });
});
