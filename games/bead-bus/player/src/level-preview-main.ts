// Entry of the level previewer (`level_preview`): draw the level's starting board once, then tell the host.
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
