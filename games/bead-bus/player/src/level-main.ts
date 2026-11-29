// Entry of the level player (`level_play`): load the level through the gateway, play it with Phaser.

import type { FinalOutcome } from "../../src/shared/index.ts";
import { hostSize, startGame } from "./boot.ts";
import { createGateway, tokenFromHash } from "./gateway.ts";
import { createHost } from "./host.ts";
import { loadLevel } from "./load.ts";
import { describeError, showError } from "./page.ts";
import { reportFailures } from "./report.ts";
import { PlayScene } from "./scene/play-scene.ts";
import { Session } from "./session.ts";

const host = createHost(window.parent);
reportFailures(host, window);
try {
  const root = document.getElementById("player");
  if (root === null) throw new Error("player: #player element missing");
  const level = await loadLevel(createGateway(location.href, tokenFromHash(location.hash)));
  startGame(root, "level-play", PlayScene, {
    session: new Session(level),
    onOutcome: (outcome: FinalOutcome) =>
      host.send({
        type: "EVENT",
        name: outcome.status === "won" ? "level_won" : "level_lost",
        data: outcome.status === "won" ? { ticks: outcome.ticks } : { reason: outcome.reason, ticks: outcome.ticks },
      }),
  });
  host.send(hostSize);
  host.send({ type: "READY" });
} catch (error) {
  host.fail(error);
  showError(describeError(error));
}
