// @vitest-environment jsdom
// Phaser 场景跑在 `Phaser.HEADLESS` 上：测场景的逻辑（点按到输入、事件上报、PREVIEW_DONE、车位与「没有空车位」的显示、
// 反馈文字、滚轮），不测像素；像素交给真实浏览器的截图自查。
import "./support/dom-stubs.ts";
import Phaser from "phaser";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { startGame } from "../../../player/src/boot.ts";
import { CANVAS_SIZE, RENDER_SCALE } from "../../../player/src/layout.ts";
import { PlayScene } from "../../../player/src/scene/play-scene.ts";
import { PreviewScene } from "../../../player/src/scene/preview-scene.ts";
import { queueCars } from "../../../player/src/targets.ts";
import { type GameEvent, type Level, PALETTE, TOOL_RECTS } from "../../../src/shared/index.ts";
import { level as testLevel } from "../support/levels.ts";
import { levelText, mechanismLevel, showcase } from "./support/levels.ts";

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

/** 无头启动一个场景，建好后返回它。 */
function boot<T extends Phaser.Scene>(scene: new () => T, key: string, data: object): Promise<T> {
  return new Promise((resolve) => {
    game = startGame(root, key, scene, data, Phaser.HEADLESS);
    game.events.once(Phaser.Core.Events.READY, () => resolve(game?.scene.getScene(key) as T));
  });
}

const texts = (scene: Phaser.Scene): string[] =>
  scene.children.list
    .filter((o): o is Phaser.GameObjects.Text => o.type === "Text" && (o as Phaser.GameObjects.Text).visible)
    .map((o) => o.text);

/** 推进 `ms` 毫秒（每帧 16 ms）。 */
function run(scene: Phaser.Scene, from: number, ms: number): number {
  let time = from;
  for (const end = from + ms; time < end; ) {
    time += 16;
    scene.update(time, 16);
  }
  return time;
}

describe("level preview", () => {
  test("draws the opening board, tells the host after the first rendered frame, then demonstrates the witness", async () => {
    let drawn = 0;
    const scene = await boot(PreviewScene, "level-preview", { level, onDrawn: () => (drawn += 1) });
    expect(game?.canvas.width).toBe(CANVAS_SIZE.width);
    expect(game?.canvas.height).toBe(CANVAS_SIZE.height);
    expect(texts(scene)).toContain("本关可用车位 5");
    // 队首车露出座位数（只露前两排）。
    for (const column of level.columns) expect(texts(scene)).toContain(String(column[0]?.seats));
    expect(drawn).toBe(0);
    game?.events.emit(Phaser.Core.Events.POST_RENDER);
    game?.events.emit(Phaser.Core.Events.POST_RENDER);
    expect(drawn).toBe(1);
    let time = 0;
    for (let i = 0; i < 400 && scene.play.state !== "won"; i++) time = run(scene, time, 1000);
    expect(scene.play.state).toBe("won");
    expect(scene.play.session.dispatched).toBe(level.witness.length);
  });
});

describe("level play", () => {
  async function play(lv: Level = level) {
    const events: GameEvent[] = [];
    const scene = await boot(PlayScene, "level-play", { level: lv, onEvent: (e: GameEvent) => events.push(e) });
    /** 按参考像素点一下（换成画布像素）。 */
    const tap = (x: number, y: number) => scene.tapAt(x * RENDER_SCALE, y * RENDER_SCALE);
    const tapCar = (id: string) => {
      const box = queueCars(scene.play).find((b) => b.id === id);
      if (box === undefined) throw new Error(`car ${id} is not drawn`);
      tap(box.x + box.w / 2, box.y + box.h / 2);
    };
    return { scene, events, tap, tapCar };
  }

  test("reports level_started and shows the five open docks, none locked", async () => {
    const { scene, events } = await play();
    expect(events).toEqual([
      { name: "level_started", data: { cars: 11, columns: 3, width: 7, height: 10, mechanisms: 0 } },
    ]);
    expect(texts(scene)).toContain("本关可用车位 5");
    expect(texts(scene).filter((t) => t === "锁")).toHaveLength(0);
    expect(scene.play.session.open).toEqual([true, true, true, true, true, false]);
  });

  test("a tap on a front car dispatches it at the next tick and reports car_dispatched", async () => {
    const { scene, events, tapCar } = await play();
    const id = scene.play.session.frontCar(level.witness[0] as number) as string;
    tapCar(id);
    expect(scene.play.session.dispatched).toBe(0);
    run(scene, 0, 50);
    expect(scene.play.session.dispatched).toBe(1);
    expect(events.at(-1)).toEqual({ name: "car_dispatched", data: { car_ids: [id], dispatched: 1, cars: 11 } });
  });

  test("with all five docks held by waiting cars a tap says there is no free dock", async () => {
    // 一列 6 辆单座车，底行是最后一辆的颜色：前 5 辆的珠子都被挡着，停满 5 个车位后第 6 辆发不出。
    const { scene, tapCar } = await play(fullDocksLevel());
    let time = 0;
    for (const id of ["0-0", "0-1", "0-2", "0-3", "0-4"]) {
      for (let i = 0; i < 400 && scene.play.tapRefusal(id) !== null; i++) time = run(scene, time, 100);
      tapCar(id);
      time = run(scene, time, 50);
    }
    for (let i = 0; i < 400 && scene.play.session.car("0-4").phase !== "docked"; i++) time = run(scene, time, 100);
    expect(scene.play.session.dispatched).toBe(5);
    expect(scene.play.tapRefusal("0-5")).toBe("noDock");
    tapCar("0-5");
    run(scene, time, 50);
    expect(scene.play.session.dispatched).toBe(5);
    expect(texts(scene)).toContain("没有空车位");
  });

  test("the tool buttons map to the tools and show what is left", async () => {
    const { scene, tap } = await play();
    const pick = TOOL_RECTS[0] as (typeof TOOL_RECTS)[number];
    tap(pick.x + pick.w / 2, pick.y + pick.h / 2);
    run(scene, 0, 50);
    expect(scene.play.state).toBe("pick");
    expect(texts(scene)).toContain("剩 1 次");
  });

  test("the restart button starts over and reports it", async () => {
    const { scene, events, tapCar, tap } = await play();
    tapCar(scene.play.session.frontCar(0) as string);
    let time = run(scene, 0, 50);
    tap(330, 28);
    time = run(scene, time, 50);
    expect(scene.play.session.dispatched).toBe(0);
    expect(events.slice(-2).map((e) => e.name)).toEqual(["level_restarted", "level_started"]);
  });

  test("playing the witness by taps wins, reports level_won once, and the popup offers another go", async () => {
    const { scene, events, tapCar, tap } = await play();
    let time = 0;
    for (const col of level.witness) {
      for (let i = 0; i < 400; i++) {
        const id = scene.play.session.frontCar(col) as string;
        if (scene.play.tapRefusal(id) === null) break;
        time = run(scene, time, 100);
      }
      tapCar(scene.play.session.frontCar(col) as string);
      time = run(scene, time, 50);
    }
    for (let i = 0; i < 200 && scene.play.state !== "won"; i++) time = run(scene, time, 500);
    expect(scene.play.state).toBe("won");
    expect(events.filter((e) => e.name === "level_won")).toHaveLength(1);
    expect(texts(scene)).toContain("通关！");
    tap(195, 444);
    run(scene, time, 50);
    expect(scene.play.state).toBe("playing");
    expect(scene.play.session.dispatched).toBe(0);
  });
});

describe("mechanisms in the player", () => {
  test("the board shows the question mark, the freeze number and the tunnel mask; a pair goes out together on one tap", async () => {
    const events: GameEvent[] = [];
    const { level: lv } = mechanismLevel();
    const scene = await boot(PlayScene, "level-play", { level: lv, onEvent: (e: GameEvent) => events.push(e) });
    expect(events[0]).toMatchObject({ name: "level_started", data: { cars: 8, mechanisms: 5 } });
    const shown = texts(scene);
    expect(shown).toContain("?");
    expect(shown).toContain("2");
    const box = queueCars(scene.play).find((b) => b.id === "2-0");
    if (box === undefined) throw new Error("the pair car is not drawn");
    scene.tapAt((box.x + box.w / 2) * RENDER_SCALE, (box.y + box.h / 2) * RENDER_SCALE);
    run(scene, 0, 50);
    expect(scene.play.session.dispatched).toBe(2);
    expect(events.at(-1)).toEqual({
      name: "car_dispatched",
      data: { car_ids: ["2-0", "3-0"], dispatched: 2, cars: 8 },
    });
  });

  test("a tap on a frozen front car shows why it cannot go, and it goes once the count is reached", async () => {
    const read = levelText(testLevel(["abc"], [["a1", "c1"], ["b1f2"]]));
    if (read === null) throw new Error("fixture is not solvable");
    const scene = await boot(PlayScene, "level-play", { level: read.level, onEvent: () => undefined });
    const box = queueCars(scene.play).find((b) => b.id === "1-0");
    if (box === undefined) throw new Error("the frozen car is not drawn");
    scene.tapAt((box.x + box.w / 2) * RENDER_SCALE, (box.y + box.h / 2) * RENDER_SCALE);
    let time = run(scene, 0, 50);
    expect(scene.play.feedback).toMatchObject({ kind: "rejected", reason: "frozen", carId: "1-0" });
    expect(texts(scene)).toContain("还冻着，再发几辆车才解冻");
    for (const id of ["0-0", "0-1"]) {
      for (let i = 0; i < 100 && scene.play.tapRefusal(id) !== null; i++) time = run(scene, time, 100);
      scene.play.send({ k: "tapCar", id });
      time = run(scene, time, 50);
    }
    expect(scene.play.tapRefusal("1-0")).toBeNull();
  });

  test("the preview demonstrates a witness that dispatches a pair in one step", async () => {
    const { level: lv } = mechanismLevel();
    const scene = await boot(PreviewScene, "level-preview", { level: lv, onDrawn: () => undefined });
    let time = 0;
    for (let i = 0; i < 400 && scene.play.state !== "won"; i++) time = run(scene, time, 1000);
    expect(scene.play.state).toBe("won");
    expect(scene.play.session.dispatched).toBe(8);
    expect(scene.play.session.dispatchSteps).toBe(lv.witness.length);
  });
});

/** 一列 6 辆单座车：从上到下 j u o q w n，前 5 辆的珠子都被底行的 n 挡着（见证不用，场景只玩前几步）。 */
function fullDocksLevel(): Level {
  const keys = ["j", "u", "o", "q", "w", "n"];
  const hex = (key: string) => PALETTE.find((c) => c.key === key)?.hex as string;
  return {
    artwork: { width: 1, height: 6, palette: Object.fromEntries(keys.map((k) => [k, hex(k)])), rows: keys },
    columns: [keys.map((color) => ({ color, seats: 1 }))],
    levelSeed: "1",
    witness: [],
  };
}

test("the wheel over a player is left to the page: inside the workbench's frame the page keeps scrolling", async () => {
  const scene = await boot(PlayScene, "level-play", { level, onEvent: () => undefined });
  const wheel = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
  scene.game.canvas.dispatchEvent(wheel);
  expect(wheel.defaultPrevented).toBe(false);
});
