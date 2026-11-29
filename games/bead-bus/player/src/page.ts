// What the page shows besides the canvas: an error a phone user can read (there is no host page around it on a LAN).
import { PlayerError } from "./errors.ts";

export function describeError(error: unknown): string {
  if (error instanceof PlayerError) return `${error.message}（${error.code}）`;
  return error instanceof Error ? error.message : String(error);
}

/** Replaces the page's content with the message. */
export function showError(message: string): void {
  const box = document.createElement("p");
  box.setAttribute("role", "alert");
  box.textContent = message;
  box.style.cssText = "margin:24px;color:#cf1322;font:15px/1.6 -apple-system,'PingFang SC',sans-serif;";
  document.body.replaceChildren(box);
}
