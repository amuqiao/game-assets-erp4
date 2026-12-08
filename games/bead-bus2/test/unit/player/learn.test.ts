// @vitest-environment jsdom
// 学习版（`level_learn`，B2-0018 §8）：Phaser 场景跑在 `Phaser.HEADLESS` 上，测行为（点按到输入、×2、任选取消、拒绝提示、
// 通关演出、cue → 槽表覆盖），不测像素；像素交给真实浏览器的截图自查。
import "./support/dom-stubs.ts";
import Phaser from "phaser";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { startGame } from "../../../player/src/boot.ts";
import { RENDER_SCALE } from "../../../player/src/layout.ts";
import { Fx } from "../../../player/src/learn/fx.ts";
import { cancelBar, POPUP_SINGLE } from "../../../player/src/learn/geometry.ts";
import { LearnScene, stepsPerFrame } from "../../../player/src/learn/learn-scene.ts";
import { CUE_SLOTS, SLOT_TABLE_KINDS } from "../../../player/src/learn/slots.ts";
import { queueCars } from "../../../player/src/targets.ts";
import { CUE_KINDS, type Cue, LEARN_LAYOUT, LEARN_PLAN, LEARN_THEME, type Level } from "../../../src/shared/index.ts";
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
  const scene = await new Promise<LearnScene>((resolve) => {
    game = startGame(
      root,
      "level-learn",
      LearnScene,
      { level: lv, onEvent: () => undefined, onCues: (c: readonly Cue[]) => cues.push(...c) },
      Phaser.HEADLESS,
    );
    game.events.once(Phaser.Core.Events.READY, () => resolve(game?.scene.getScene("level-learn") as LearnScene));
  });
  /** 按参考像素点一下。 */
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
function run(scene: LearnScene, from: number, ms: number): number {
  let time = from;
  for (const end = from + ms; time < end; ) {
    time += 17;
    scene.update(time);
  }
  return time;
}

describe("the learn player", () => {
  test("runs on the learn plan and layout, and a tap on a front car dispatches it with its cues", async () => {
    const { scene, cues, tapCar } = await boot();
    expect(scene.play.plan).toBe(LEARN_PLAN);
    expect(scene.play.layout).toBe(LEARN_LAYOUT);
    expect(texts(scene)).toContain("学习版 · 第 1 局");
    const id = scene.play.session.frontCar(level.witness[0] as number) as string;
    tapCar(id);
    run(scene, 0, 1500);
    expect(scene.play.session.dispatched).toBe(1);
    expect(cues.some((c) => c.kind === "tap.accepted")).toBe(true);
    expect(cues.some((c) => c.kind === "car.arrived")).toBe(true);
  });

  test("every cue kind is mapped to animation slots, and the mapped slots exist in the theme", () => {
    expect([...SLOT_TABLE_KINDS].sort()).toEqual([...CUE_KINDS].sort());
    const fx = new Fx(LEARN_THEME, CUE_SLOTS, { theme: LEARN_THEME, plan: LEARN_PLAN });
    // 对每种 cue 的一个样例求值：槽名都在主题里（Fx.play 会读 theme.slots[slot]，缺了会抛错）。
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

  test("×2 runs two steps for every tick, plain play runs one", async () => {
    expect(stepsPerFrame(1, false)).toBe(1);
    expect(stepsPerFrame(1, true)).toBe(2);
    const { scene, tapRect } = await boot();
    scene.update(0);
    const before = scene.play.stepCount;
    scene.update(17);
    expect(scene.play.stepCount - before).toBe(1);
    // 版面里的第三个道具按钮是 ×2 开关。
    tapRect(LEARN_LAYOUT.tools[2] as (typeof LEARN_LAYOUT.tools)[number]);
    expect(scene.fast).toBe(true);
    const mid = scene.play.stepCount;
    scene.update(34);
    expect(scene.play.stepCount - mid).toBe(2);
  });

  test("the pick tool enters pick mode, and the cancel bar leaves it with the count unspent", async () => {
    const { scene, cues, tapRect } = await boot();
    const left = scene.play.toolsLeft("pick");
    tapRect(LEARN_LAYOUT.tools[0] as (typeof LEARN_LAYOUT.tools)[number]);
    let time = run(scene, 0, 100);
    expect(scene.play.state).toBe("pick");
    // 上移量跟着进入演出走，播完是版面的 pickShift。
    time = run(scene, time, 1000);
    expect(scene.fx.pickProgress()).toBe(1);
    tapRect(cancelBar(LEARN_LAYOUT));
    time = run(scene, time, 100);
    expect(scene.play.state).toBe("playing");
    expect(scene.play.toolsLeft("pick")).toBe(left);
    expect(cues.find((c) => c.kind === "pick.exited")).toMatchObject({ reason: "cancel" });
    run(scene, time, 1000);
    expect(scene.fx.pickProgress()).toBe(0);
  });

  test("a tap on a car behind the front shows why in the bottom line", async () => {
    const { scene, cues, tapCar } = await boot();
    const second = scene.play.session.columns[0]?.[1] as string;
    tapCar(second);
    run(scene, 0, 100);
    expect(cues.find((c) => c.kind === "tap.rejected")).toMatchObject({ reason: "notFront" });
    expect(texts(scene)).toContain("只能点队首的车");
  });

  test("the sixth dock is unlocked by a tap on it", async () => {
    const { scene, tapRect } = await boot();
    expect(scene.play.session.sixthOpened).toBe(false);
    expect(texts(scene)).toContain("解锁");
    tapRect(LEARN_LAYOUT.docks[5] as (typeof LEARN_LAYOUT.docks)[number]);
    run(scene, 0, 100);
    expect(scene.play.session.sixthOpened).toBe(true);
  });

  test("mechanism cars are drawn from the view: question mark, freeze count, tunnel mask; a pair goes together", async () => {
    const { scene, tapCar } = await boot(mechanismLevel().level);
    const shown = texts(scene);
    expect(shown).toContain("?");
    expect(shown).toContain("2");
    tapCar("2-0");
    run(scene, 0, 100);
    expect(scene.play.session.dispatched).toBe(2);
  });

  test("playing the witness wins; the restart button appears only after the title, and starts a new attempt", async () => {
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
    // 演出还没播完：点按钮的位置不算数。
    expect(scene.winReady).toBe(false);
    tapRect(POPUP_SINGLE);
    time = run(scene, time, 50);
    expect(scene.play.state).toBe("won");
    time = run(scene, time, 2000);
    expect(scene.winReady).toBe(true);
    expect(texts(scene)).toContain("通关");
    tapRect(POPUP_SINGLE);
    run(scene, time, 100);
    expect(scene.play.state).toBe("playing");
    expect(scene.play.session.dispatched).toBe(0);
    expect(texts(scene)).toContain("学习版 · 第 2 局");
  });
});
