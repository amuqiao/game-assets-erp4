// 关卡试玩入口（`level_play`，B2-0009 §1）：经网关取关卡、读取（含见证重放），用 Phaser 试玩；事件转给宿主。
import { hostSize, startGame } from "./boot.ts";
import { createGateway, tokenFromHash } from "./gateway.ts";
import { createHost } from "./host.ts";
import { loadLevel } from "./load.ts";
import { describeError, showError } from "./page.ts";
import { reportFailures } from "./report.ts";
import { PlayScene, type PlaySceneData } from "./scene/play-scene.ts";

const host = createHost(window.parent);
reportFailures(host, window);
try {
  const root = document.getElementById("player");
  if (root === null) throw new Error("player: #player element missing");
  const level = await loadLevel(createGateway(location.href, tokenFromHash(location.hash)));
  const data: PlaySceneData = {
    level,
    onEvent: (event) =>
      host.send(
        event.data === undefined
          ? { type: "EVENT", name: event.name }
          : { type: "EVENT", name: event.name, data: event.data },
      ),
  };
  startGame(root, "level-play", PlayScene, data);
  host.send(hostSize);
  host.send({ type: "READY" });
} catch (error) {
  host.fail(error);
  showError(describeError(error));
}
