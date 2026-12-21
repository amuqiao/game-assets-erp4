import { DepartureMotion } from "../../src/shared/motion/cat-v1.ts";
import { motionTemplates } from "../../src/shared/motion/manifest.ts";
import type { Gateway } from "./gateway.ts";
import type { Host } from "./host.ts";
import { createMotionCanvas } from "./motion-canvas.ts";
import { loadMotion } from "./motion-load.ts";
import {
  createMotionRuntime,
  DEFAULT_MOTION_PLAYBACK_RATE,
  MOTION_PLAYBACK_RATES,
  type MotionState,
} from "./motion-runtime.ts";
import { describeError } from "./page.ts";

export const MOTION_SIZE = { width: 390, height: 640 };
const previewSize = { width: 390, height: 220 };
const draftSize = { width: 390, height: 280 };

/** 每次打开拥有独立取消标记；晚到的网关响应不能重建已关闭的页面。 */
export function mountMotionPage(
  root: HTMLElement,
  gateway: Gateway | { draft: string },
  host: Host,
  target: Window,
  doc: Document,
) {
  const loading = doc.createElement("p");
  loading.className = "notice";
  loading.setAttribute("role", "status");
  loading.textContent = "正在读取程序动效…";
  root.replaceChildren(loading);
  const controller = new AbortController();
  let runtime: ReturnType<typeof createMotionRuntime<DepartureMotion>> | undefined;
  let detach = () => {};
  let zoom = 1;
  const close = () => {
    controller.abort();
    runtime?.dispose();
    detach();
    target.removeEventListener("pagehide", close);
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
  };
  const fail = (error: unknown) => {
    if (controller.signal.aborted) return;
    close();
    host.fail(error);
    const message = doc.createElement("p");
    message.className = "notice error";
    message.setAttribute("role", "alert");
    message.textContent = describeError(error);
    root.replaceChildren(message);
  };
  const onError = (event: ErrorEvent) => fail(event.error ?? new Error(event.message));
  const onRejection = (event: PromiseRejectionEvent) => fail(event.reason);
  target.addEventListener("pagehide", close);
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);

  const ready = (async () => {
    try {
      const asset = await loadMotion(gateway, controller.signal);
      if (controller.signal.aborted) return;
      root.dataset.purpose = asset.purpose;
      const isPlay = asset.purpose === "PLAY";
      const playable = asset.purpose !== "PREVIEW";
      if (!isPlay) zoom = 2;
      const heading = doc.createElement("h1");
      heading.textContent = asset.title;
      const canvas = doc.createElement("canvas");
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", motionTemplates[asset.config.template].title);
      const footer = doc.createElement("footer");
      footer.hidden = !playable;
      heading.hidden = !isPlay;
      const status = doc.createElement("output");
      status.setAttribute("aria-live", "polite");
      const controls = doc.createElement("nav");
      controls.setAttribute("aria-label", "动效播放控制");
      const button = (text: string) => {
        const element = doc.createElement("button");
        element.type = "button";
        element.textContent = text;
        return element;
      };
      const pause = button("暂停");
      const replay = button("重播");
      const simulate = button("模拟就绪");
      const scale = button("1×");
      scale.setAttribute("aria-label", "切换缩放比例");
      if (isPlay) controls.append(pause, replay, simulate, scale);
      const rate = doc.createElement("select");
      if (playable) {
        const label = doc.createElement("label");
        label.textContent = "倍速";
        for (const value of MOTION_PLAYBACK_RATES) {
          const option = doc.createElement("option");
          option.value = String(value);
          option.textContent = `${value}×`;
          rate.append(option);
        }
        rate.value = String(DEFAULT_MOTION_PLAYBACK_RATE);
        label.append(rate);
        controls.append(label);
      }
      const update = (state: MotionState) => {
        const focused = doc.activeElement;
        pause.textContent = state.paused ? "继续" : "暂停";
        pause.disabled = state.done;
        simulate.disabled = state.ready || state.done;
        if (state.done && (focused === pause || focused === simulate)) replay.focus();
        else if (state.ready && focused === simulate) pause.focus();
        status.textContent = state.done
          ? "已离场 · 点击重播"
          : `${state.ready ? "正在淡出" : "等待就绪"}${state.paused ? " · 已暂停" : state.hidden ? " · 后台暂停" : ""}`;
      };
      if (isPlay) footer.append(status);
      footer.append(controls);
      root.replaceChildren(canvas, heading, footer);
      const draw = createMotionCanvas(canvas, asset.config, target.devicePixelRatio);
      runtime = createMotionRuntime({
        purpose: asset.purpose === "DRAFT" ? "PLAY" : asset.purpose,
        create: () => new DepartureMotion(),
        draw: (motion) => draw(motion, zoom),
        scheduler: {
          request: (callback) => target.requestAnimationFrame(callback),
          cancel: (id) => target.cancelAnimationFrame(id),
        },
        hidden: doc.hidden,
        changed: update,
        failed: fail,
      });
      if (controller.signal.aborted) {
        runtime.dispose();
        return;
      }
      const onPause = () => runtime?.pause();
      const onReplay = () => runtime?.replay();
      const onReady = () => runtime?.ready();
      const onRate = () => {
        const selected = MOTION_PLAYBACK_RATES[rate.selectedIndex];
        if (selected !== undefined) runtime?.setPlaybackRate(selected);
      };
      const onZoom = () => {
        zoom = zoom === 1 ? 2 : 1;
        scale.textContent = `${zoom}×`;
        scale.setAttribute("aria-pressed", String(zoom === 2));
        runtime?.redraw();
      };
      scale.setAttribute("aria-pressed", "false");
      const onVisibility = () => runtime?.visibility(doc.hidden);
      const onResize = () => runtime?.redraw();
      pause.addEventListener("click", onPause);
      replay.addEventListener("click", onReplay);
      simulate.addEventListener("click", onReady);
      scale.addEventListener("click", onZoom);
      rate.addEventListener("change", onRate);
      target.addEventListener("resize", onResize);
      if (playable) doc.addEventListener("visibilitychange", onVisibility);
      detach = () => {
        pause.removeEventListener("click", onPause);
        replay.removeEventListener("click", onReplay);
        simulate.removeEventListener("click", onReady);
        scale.removeEventListener("click", onZoom);
        rate.removeEventListener("change", onRate);
        target.removeEventListener("resize", onResize);
        doc.removeEventListener("visibilitychange", onVisibility);
      };
      const size = isPlay ? MOTION_SIZE : playable ? draftSize : previewSize;
      host.send({ type: "SIZE", ...size });
      host.send({ type: "READY" });
      if (asset.purpose === "PREVIEW") host.send({ type: "PREVIEW_DONE" });
    } catch (error) {
      fail(error);
    }
  })();
  return { close, ready };
}
