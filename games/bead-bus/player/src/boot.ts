// Shared start-up of the two canvas players: the Phaser game and the size they report to the host.
import Phaser from "phaser";
import { CANVAS_SIZE, LOGICAL_SIZE } from "./layout.ts";

/**
 * A canvas-renderer game filling `parent`. The canvas is `RENDER_SCALE` times the logical size and scaled down by CSS
 * (FIT), so it stays sharp on 2x screens. `windowEvents: false` keeps Phaser from touching `window.top`, which the
 * sandbox forbids.
 */
export function startGame(
  parent: HTMLElement,
  key: string,
  scene: new () => Phaser.Scene,
  data: object,
  type: number = Phaser.CANVAS,
): Phaser.Game {
  const game = new Phaser.Game(gameConfig(parent, type));
  game.scene.add(key, scene, true, data);
  return game;
}

/**
 * The game's configuration. Phaser's config defaults `input.mouse.preventDefaultWheel` to true, which swallows the
 * wheel over the canvas: inside the workbench's frame the page around it stops scrolling. The players only take taps,
 * so the wheel is left to the page.
 */
export function gameConfig(parent: HTMLElement, type: number): Phaser.Types.Core.GameConfig {
  return {
    type,
    parent,
    width: CANVAS_SIZE.width,
    height: CANVAS_SIZE.height,
    banner: false,
    autoFocus: false,
    audio: { noAudio: true },
    input: { windowEvents: false, mouse: { preventDefaultWheel: false } },
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    scene: [],
  };
}

export const hostSize = { type: "SIZE", width: LOGICAL_SIZE.width, height: LOGICAL_SIZE.height } as const;
