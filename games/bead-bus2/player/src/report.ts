// 页面级的错误上报；与 boot.ts 分开，不画画布的入口（画作查看）就不会把 Phaser 拉进来。
import type { Host } from "./host.ts";
import { describeError, showError } from "./page.ts";

/** 没被接住的错误（场景在 Phaser 循环里抛出、被拒绝的 promise）与读取失败一样上报。 */
export function reportFailures(host: Host, target: Window): void {
  const report = (error: unknown): void => {
    host.fail(error);
    showError(describeError(error));
  };
  target.addEventListener("error", (event) => report(event.error ?? new Error(event.message)));
  target.addEventListener("unhandledrejection", (event) => report(event.reason));
}
