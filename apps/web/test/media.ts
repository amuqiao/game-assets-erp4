// jsdom 没有媒体播放：`play` / `pause` / `paused` 在这里替身，状态靠它们发的 `play` / `pause` 事件走，同浏览器一样。
import { vi } from "vitest";

export function stubMedia() {
  const state = { paused: true };
  const play = vi.fn(function (this: HTMLMediaElement) {
    state.paused = false;
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
  const pause = vi.fn(function (this: HTMLMediaElement) {
    state.paused = true;
    this.dispatchEvent(new Event("pause"));
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(pause);
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(() => state.paused);
  return { play, pause, state };
}
