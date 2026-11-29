// 画布之外页面要显示的东西：手机扫码打开时外面没有宿主页，错误要写在页面里。
import { PlayerError } from "./errors.ts";

export function describeError(error: unknown): string {
  if (error instanceof PlayerError) return `${error.message}（${error.code}）`;
  return error instanceof Error ? error.message : String(error);
}

/** 用这条消息替换页面内容。 */
export function showError(message: string): void {
  const box = document.createElement("p");
  box.setAttribute("role", "alert");
  box.textContent = message;
  box.style.cssText = "margin:24px;color:#cf1322;font:15px/1.6 -apple-system,'PingFang SC',sans-serif;";
  document.body.replaceChildren(box);
}
