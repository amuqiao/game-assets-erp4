// 画布关卡页（试玩器 1「关卡试玩」与试玩器 2「学习版」）共用的启动：宿主握手、取关卡、启动 Phaser、事件转给宿主、
// 错误上报。两个入口只差场景与场景数据。
import type Phaser from "phaser";
import type { GameEvent, Level } from "../../src/shared/index.ts";
import { hostSize, startGame } from "./boot.ts";
import { createGateway, tokenFromHash } from "./gateway.ts";
import { createHost } from "./host.ts";
import { loadLevel } from "./load.ts";
import { describeError, showError } from "./page.ts";
import { reportFailures } from "./report.ts";

/** 场景数据由入口按关卡与「事件 → 宿主」的出口拼出来。 */
export async function startLevelPage(
  key: string,
  scene: new () => Phaser.Scene,
  makeData: (level: Level, onEvent: (event: GameEvent) => void) => object,
): Promise<void> {
  const host = createHost(window.parent);
  reportFailures(host, window);
  try {
    const root = document.getElementById("player");
    if (root === null) throw new Error("player: #player element missing");
    const level = await loadLevel(createGateway(location.href, tokenFromHash(location.hash)));
    const onEvent = (event: GameEvent): void =>
      host.send(
        event.data === undefined
          ? { type: "EVENT", name: event.name }
          : { type: "EVENT", name: event.name, data: event.data },
      );
    startGame(root, key, scene, makeData(level, onEvent));
    host.send(hostSize);
    host.send({ type: "READY" });
  } catch (error) {
    host.fail(error);
    showError(describeError(error));
  }
}
