// 关卡预览入口（`level_preview`，B2-0009 §1）：画开局画面后报 `PREVIEW_DONE`，再沿获胜见证自动演示。
import { hostSize, startGame } from "./boot.ts";
import { createGateway, tokenFromHash } from "./gateway.ts";
import { createHost } from "./host.ts";
import { loadLevel } from "./load.ts";
import { describeError, showError } from "./page.ts";
import { reportFailures } from "./report.ts";
import { PreviewScene } from "./scene/preview-scene.ts";

const host = createHost(window.parent);
reportFailures(host, window);
try {
  const root = document.getElementById("player");
  if (root === null) throw new Error("player: #player element missing");
  const level = await loadLevel(createGateway(location.href, tokenFromHash(location.hash)));
  startGame(root, "level-preview", PreviewScene, { level, onDrawn: () => host.send({ type: "PREVIEW_DONE" }) });
  host.send(hostSize);
  host.send({ type: "READY" });
} catch (error) {
  host.fail(error);
  showError(describeError(error));
}
