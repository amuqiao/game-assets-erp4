// 两个画布试玩器共用的启动：Phaser 游戏与报给宿主的尺寸。
import Phaser from "phaser";
import { CANVAS_SIZE, LOGICAL_SIZE } from "./layout.ts";

/**
 * 填满 `parent` 的 canvas 渲染器游戏。画布是逻辑尺寸的 `RENDER_SCALE` 倍，由 CSS 缩回（FIT），2 倍屏清晰。
 * `windowEvents: false` 不让 Phaser 碰 `window.top`（沙箱禁止）。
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
 * 游戏配置。Phaser 的 `input.mouse.preventDefaultWheel` 默认为真，会吞掉画布上的滚轮：嵌在工作台的框里时外面的页面
 * 就滚不动了。试玩器只接点按，滚轮留给页面（测试版 M5 修过）。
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
