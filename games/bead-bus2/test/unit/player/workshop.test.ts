// @vitest-environment jsdom
// 二创（`level_workshop`，B2-0018 §8）：Phaser 场景跑在 `Phaser.HEADLESS` 上，测行为（入口启动、点按到输入、四种机制、
// 通关演出播完才能重新开始）与不变量（主题过读取器、槽与音效键集合与学习版相同），不测像素；像素交给真实浏览器的截图自查。
import "./support/dom-stubs.ts";
import Phaser from "phaser";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { durationMs } from "../../../player/src/audio/synth.ts";
import { startGame } from "../../../player/src/boot.ts";
import { RENDER_SCALE } from "../../../player/src/layout.ts";
import { Fx } from "../../../player/src/learn/fx.ts";
import { CUE_SLOTS } from "../../../player/src/learn/slots.ts";
import { queueCars } from "../../../player/src/targets.ts";
import { WORKSHOP_POPUPS } from "../../../player/src/workshop/popups.ts";
import { WorkshopScene } from "../../../player/src/workshop/workshop-scene.ts";
import {
  CUE_KINDS,
  type Cue,
  LEARN_LAYOUT,
  LEARN_PLAN,
  LEARN_THEME,
  type Level,
  readTheme,
  SFX_IDS,
  SLOT_IDS,
  WORKSHOP_THEME,
} from "../../../src/shared/index.ts";
import { mechanismLevel, showcase } from "./support/levels.ts";

const { level } = showcase();
let game: Phaser.Game | null = null;
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div");
  document.body.replaceChildren(root);
});

afterEach(() => {
  game?.destroy(true);
  game = null;
});

async function boot(lv: Level = level) {
  const cues: Cue[] = [];
  const scene = await new Promise<WorkshopScene>((resolve) => {
    game = startGame(
      root,
      "level-workshop",
      WorkshopScene,
      { level: lv, onEvent: () => undefined, onCues: (c: readonly Cue[]) => cues.push(...c) },
      Phaser.HEADLESS,
    );
    game.events.once(Phaser.Core.Events.READY, () => resolve(game?.scene.getScene("level-workshop") as WorkshopScene));
  });
  const tap = (x: number, y: number): void => scene.tapAt(x * RENDER_SCALE, y * RENDER_SCALE);
  const tapRect = (r: { x: number; y: number; w: number; h: number }): void => tap(r.x + r.w / 2, r.y + r.h / 2);
  const tapCar = (id: string): void => {
    const box = queueCars(scene.play).find((b) => b.id === id);
    if (box === undefined) throw new Error(`car ${id} is not drawn`);
    tapRect({ ...box, y: box.y - scene.play.layout.pickShift * scene.fx.pickProgress() });
  };
  return { scene, cues, tap, tapRect, tapCar };
}

const texts = (scene: Phaser.Scene): string[] =>
  scene.children.list
    .filter((o): o is Phaser.GameObjects.Text => o.type === "Text" && (o as Phaser.GameObjects.Text).visible)
    .map((o) => o.text);

/** 推进 `ms` 毫秒（每帧 17 ms，保证每帧至少一个 tick）。 */
function run(scene: WorkshopScene, from: number, ms: number): number {
  let time = from;
  for (const end = from + ms; time < end; ) {
    time += 17;
    scene.update(time);
  }
  return time;
}

describe("the workshop theme", () => {
  test("reads back unchanged, and its slot and sfx keys are exactly the learn theme's", () => {
    expect(readTheme(JSON.parse(JSON.stringify(WORKSHOP_THEME)))).toEqual(WORKSHOP_THEME);
    expect(Object.keys(WORKSHOP_THEME.slots).sort()).toEqual(Object.keys(LEARN_THEME.slots).sort());
    expect(Object.keys(WORKSHOP_THEME.slots).sort()).toEqual([...SLOT_IDS].sort());
    expect(Object.keys(WORKSHOP_THEME.sfx).sort()).toEqual(Object.keys(LEARN_THEME.sfx).sort());
    expect(Object.keys(WORKSHOP_THEME.sfx).sort()).toEqual([...SFX_IDS].sort());
  });

  test("every cue kind maps to slots that exist in it, with the slot parameters the table reads", () => {
    const fx = new Fx(WORKSHOP_THEME, CUE_SLOTS, { theme: WORKSHOP_THEME, plan: LEARN_PLAN });
    const samples: Record<string, unknown> = {
      carId: "a",
      carIds: ["a"],
      dock: 0,
      col: 0,
      seqs: [1],
      tool: "pick",
      reason: "frozen",
      free: 1,
      open: 5,
      atFront: true,
      progress: 10,
      cause: "stuck",
    };
    for (const kind of CUE_KINDS)
      expect(() => fx.observe({ attempt: 0, step: 1, tick: 1, kind, ...samples } as unknown as Cue)).not.toThrow();
  });

  test("the workshop sound kit has a recipe for every sfx slot and keeps the tap short", () => {
    const variant = (id: string): string | undefined =>
      ({
        "sfx.counter": "freeze",
        "sfx.break": "freeze",
        "sfx.tool": "pick-in",
        "sfx.popup": "offer",
        "sfx.end": "win",
      })[id];
    for (const id of SFX_IDS) {
      const v = variant(id);
      expect(() => durationMs({ id, ...(v === undefined ? {} : { variant: v }) }, "workshop")).not.toThrow();
    }
    expect(durationMs({ id: "sfx.tap" }, "workshop") as number).toBeLessThanOrEqual(100);
  });
});

describe("the workshop player", () => {
  test("runs on the learn plan and layout, and a tap on a front car dispatches it with its cues", async () => {
    const { scene, cues, tapCar } = await boot();
    expect(scene.play.plan).toBe(LEARN_PLAN);
    expect(scene.play.layout).toBe(LEARN_LAYOUT);
    expect(texts(scene)).toContain("拼豆工坊 · 第 1 局");
    const id = scene.play.session.frontCar(level.witness[0] as number) as string;
    tapCar(id);
    run(scene, 0, 1500);
    expect(scene.play.session.dispatched).toBe(1);
    expect(cues.some((c) => c.kind === "tap.accepted")).toBe(true);
    expect(cues.some((c) => c.kind === "car.arrived")).toBe(true);
  });

  test("the entry animation plays on start and is over within a second", async () => {
    const { scene } = await boot();
    expect(scene.fx.t("level.transition", "stage")).toBe(0);
    run(scene, 0, 1000);
    expect(scene.fx.t("level.transition", "stage")).toBe(1);
  });

  test("the four mechanisms are drawn from the view: question mark, freeze count, tunnel number; a pair goes together", async () => {
    const { scene, tapCar } = await boot(mechanismLevel().level);
    const shown = texts(scene);
    expect(shown).toContain("?");
    expect(shown).toContain("2");
    expect(shown).toContain("1");
    tapCar("2-0");
    run(scene, 0, 100);
    expect(scene.play.session.dispatched).toBe(2);
  });

  test("a tap on a car behind the front shows why in the bottom line", async () => {
    const { scene, cues, tapCar } = await boot();
    tapCar(scene.play.session.columns[0]?.[1] as string);
    run(scene, 0, 100);
    expect(cues.find((c) => c.kind === "tap.rejected")).toMatchObject({ reason: "notFront" });
    expect(texts(scene)).toContain("只能点队首的车");
  });

  test("the pick tool shows the banner, and the cancel bar leaves pick mode", async () => {
    const { scene, tapRect } = await boot();
    tapRect(LEARN_LAYOUT.tools[0] as (typeof LEARN_LAYOUT.tools)[number]);
    let time = run(scene, 0, 1200);
    expect(scene.play.state).toBe("pick");
    expect(texts(scene).some((t) => t.startsWith("镊子任选"))).toBe(true);
    expect(texts(scene)).toContain("取消任选");
    const bar = LEARN_LAYOUT.tools as readonly { x: number; y: number; w: number; h: number }[];
    tapRect({ x: (bar[0] as { x: number }).x, y: (bar[0] as { y: number }).y + 26, w: 300, h: 44 });
    time = run(scene, time, 1000);
    expect(scene.play.state).toBe("playing");
  });

  test("playing the witness wins; the restart button appears only after the whole ironing and framing sequence", async () => {
    const { scene, tapCar, tapRect } = await boot();
    let time = 0;
    for (const col of level.witness) {
      for (let i = 0; i < 400; i++) {
        if (scene.play.tapRefusal(scene.play.session.frontCar(col) as string) === null) break;
        time = run(scene, time, 100);
      }
      tapCar(scene.play.session.frontCar(col) as string);
      time = run(scene, time, 50);
    }
    for (let i = 0; i < 200 && scene.play.state !== "won"; i++) time = run(scene, time, 500);
    expect(scene.play.state).toBe("won");
    // 熨烫还没播完：标题与按钮都没有，点按钮的位置不算数。
    expect(scene.winReady).toBe(false);
    expect(texts(scene)).not.toContain("再做一幅");
    tapRect(WORKSHOP_POPUPS.win);
    time = run(scene, time, 50);
    expect(scene.play.state).toBe("won");
    // 熨烫播完、木框落下之后才出现「再做一幅」。
    time = run(scene, time, 4000);
    expect(scene.winReady).toBe(true);
    expect(texts(scene)).toContain("作品完成");
    expect(texts(scene)).toContain("再做一幅");
    tapRect(WORKSHOP_POPUPS.win);
    run(scene, time, 100);
    expect(scene.play.state).toBe("playing");
    expect(scene.play.session.dispatched).toBe(0);
    expect(texts(scene)).toContain("拼豆工坊 · 第 2 局");
  });
});
