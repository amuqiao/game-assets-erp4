// 试玩器占位（合同先行阶段）：入口已登记、能构建能打开，但还没有实现（B2 3D）。页面显示原因，并按 `erp4.play/1`
// 向宿主报 `ERROR`，不假装成功。3D 会把三个入口换成真正的适配层与场景（B2-0009）。
import { isPlayMessage, playMessage } from "@erp4/sdk/play";

export function showPlaceholder(entry: string): void {
  const root = document.getElementById("player");
  if (root === null) throw new Error("player: #player element missing");
  root.textContent = `珠车 2 · ${entry}：试玩器尚未实现`;
  const message = playMessage({ type: "ERROR", code: "PLAYER_FAILED", message: `Not implemented: B2 3D (${entry})` });
  if (!isPlayMessage(message)) throw new Error("player: refusing to send a malformed ERROR message");
  window.parent.postMessage(message, "*");
}
