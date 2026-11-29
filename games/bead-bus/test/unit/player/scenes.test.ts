// @vitest-environment jsdom
// The Phaser scenes on `Phaser.HEADLESS` (ADR-0004 M4 依赖): the logic of the scenes (input to session, banners,
// outcome reporting, PREVIEW_DONE), not pixels; pixels belong to a real browser.
import "./support/dom-stubs.ts";
import Phaser from "phaser";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { startGame } from "../../../player/src/boot.ts";
import { TICKS_PER_SECOND } from "../../../player/src/clock.ts";
import { CANVAS_SIZE, columnAt, layoutFor } from "../../../player/src/layout.ts";
import { PlayScene } from "../../../player/src/scene/play-scene.ts";
import { PreviewScene } from "../../../player/src/scene/preview-scene.ts";
import { Session } from "../../../player/src/session.ts";
import type { FinalOutcome } from "../../../src/shared/index.ts";
import { firstLevel } from "./support/levels.ts";

const { level } = firstLevel();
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

/** Starts a scene headless and resolves with it once created. */
function boot<T extends Phaser.Scene>(scene: new () => T, key: string, data: object): Promise<T> {
  return new Promise((resolve) => {
    game = startGame(root, key, scene, data, Phaser.HEADLESS);
    game.events.once(Phaser.Core.Events.READY, () => resolve(game?.scene.getScene(key) as T));
  });
}

const texts = (scene: Phaser.Scene): string[] =>
  scene.children.list
    .filter((o): o is Phaser.GameObjects.Text => o.type === "Text" && (o as Phaser.GameObjects.Text).visible)
    .map((o) => (o as Phaser.GameObjects.Text).text);

describe("level preview", () => {
  test("draws the starting board and tells the host once the first frame is rendered", async () => {
    let drawn = 0;
    const scene = await boot(PreviewScene, "level-preview", { level, onDrawn: () => (drawn += 1) });
    expect(game?.canvas.width).toBe(CANVAS_SIZE.width);
    expect(game?.canvas.height).toBe(CANVAS_SIZE.height);
    // Every column's front car shows its seats, and the dock is empty: the starting position.
    const heads = level.columns.map((column) => String(column[0]?.seats));
    for (const head of heads) expect(texts(scene)).toContain(head);
    expect(drawn).toBe(0);
    game?.events.emit(Phaser.Core.Events.POST_RENDER);
    game?.events.emit(Phaser.Core.Events.POST_RENDER);
    expect(drawn).toBe(1);
  });
});

describe("level play", () => {
  async function play(onOutcome: (outcome: FinalOutcome) => void = () => undefined) {
    const session = new Session(level);
    const scene = await boot(PlayScene, "level-play", { session, onOutcome });
    const layout = layoutFor(level, CANVAS_SIZE.width, CANVAS_SIZE.height);
    const tapColumn = (c: number) => {
      const strip = layout.columns[c];
      scene.tapAt((strip?.x ?? 0) + (strip?.w ?? 0) / 2, (strip?.y ?? 0) + 5);
    };
    return { session, scene, tapColumn };
  }

  test("waits for the first tap, which starts the clock and is not a move", async () => {
    const { session, scene, tapColumn } = await play();
    expect(texts(scene)).toContain("点按开始");
    scene.update(1000);
    scene.update(2000);
    expect(session.run.tick).toBe(0);
    tapColumn(0);
    expect(session.started).toBe(true);
    expect(session.run.inputs).toEqual([]);
    expect(texts(scene)).not.toContain("点按开始");
  });

  test("a tap on a column becomes an input at the next tick; frames of any length run whole ticks", async () => {
    const { session, scene, tapColumn } = await play();
    tapColumn(0);
    tapColumn(0);
    scene.update(0);
    expect(session.run.tick).toBe(0);
    tapColumn(level.witness[0]?.column ?? 0);
    // 1.5 s in six frames of the longest counted length.
    for (let time = 250; time <= 1500; time += 250) scene.update(time);
    expect(session.run.tick).toBe(1.5 * TICKS_PER_SECOND);
    expect(session.run.inputs).toHaveLength(1);
    expect(session.run.inputs[0]?.tick).toBe(0);
  });

  test("a run that reaches its end is reported once, then a tap restarts it", async () => {
    const outcomes: FinalOutcome[] = [];
    const { session, scene, tapColumn } = await play((outcome) => outcomes.push(outcome));
    tapColumn(0);
    let time = 0;
    scene.update(time);
    while (session.outcome === null) {
      time += 250;
      scene.update(time);
    }
    scene.update(time + 250);
    expect(outcomes).toEqual([session.outcome]);
    expect(outcomes[0]?.status).toBe("lost");
    expect(texts(scene).join("")).toMatch(/重来/);
    tapColumn(0);
    expect(session.outcome).toBeNull();
    expect(session.started).toBe(false);
    expect(texts(scene)).toContain("点按开始");
  });

  test("the scene and the input mapping agree on where a column is", async () => {
    const { scene } = await play();
    const layout = layoutFor(level, scene.scale.width, scene.scale.height);
    expect(scene.scale.width).toBe(CANVAS_SIZE.width);
    for (const [c, strip] of layout.columns.entries()) expect(columnAt(layout, strip.x + 1, strip.y + 1)).toBe(c);
  });
});

test("the wheel over a player is left to the page: inside the workbench's frame the page keeps scrolling", async () => {
  const scene = await boot(PlayScene, "level-play", { session: new Session(level), onOutcome: () => undefined });
  const wheel = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
  scene.game.canvas.dispatchEvent(wheel);
  expect(wheel.defaultPrevented).toBe(false);
});
