// Player entry: talks to the workbench host only through @erp4/sdk/play (postMessage). Rendering arrives in M4.
import { totalScore } from "../../src/shared/index.ts";

const root = document.getElementById("player");
if (root === null) throw new Error("player: #player element missing");
root.textContent = `example player · ${totalScore([])}`;
