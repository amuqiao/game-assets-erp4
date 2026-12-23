// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Gateway, PlayShareContext } from "../../../player/src/gateway.ts";
import { mountMotionPage } from "../../../player/src/motion-page.ts";
import { DepartureMotion } from "../../../src/shared/motion/cat-v1.ts";
import { defaultMotion, motionConfig } from "../../../src/shared/motion/config.ts";
import { motionTemplates } from "../../../src/shared/motion/manifest.ts";

function share(purpose: "PREVIEW" | "PLAY" = "PLAY"): PlayShareContext {
  return {
    share: { id: "s1", player_id: "motion_view", purpose, expires_at: "2026-12-21T00:00:00Z" },
    game: { id: "pixel-bus", title: "Pixel Bus" },
    product: { id: "procedural_motion" },
    item: {
      id: "i1",
      title: "小猫扑像素",
      attributes: {},
      content: { media_type: "application/json", size_bytes: 100 },
    },
    sources: [],
  } as unknown as PlayShareContext;
}

const dataBlob = (text = JSON.stringify(defaultMotion)) =>
  ({
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
  }) as Blob;

function setup(purpose: "PREVIEW" | "PLAY" = "PLAY") {
  const root = document.createElement("main");
  document.body.replaceChildren(root);
  const host = { send: vi.fn(), fail: vi.fn() };
  const gateway: Gateway = { share: vi.fn(async () => share(purpose)), content: vi.fn(async () => dataBlob()) };
  return { root, host, gateway };
}

const cleanups: (() => void)[] = [];
beforeEach(() => {
  Object.defineProperty(document, "hidden", { configurable: true, value: false });
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({
    width: 390,
    height: 640,
  } as DOMRect);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    roundRect: vi.fn(),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.restoreAllMocks();
});

function mount(h: ReturnType<typeof setup>) {
  const player = mountMotionPage(h.root, h.gateway, h.host, window, document);
  cleanups.push(player.close);
  return player;
}

describe("motion player page", () => {
  test("PREVIEW reports SIZE READY PREVIEW_DONE after drawing and never schedules", async () => {
    const h = setup("PREVIEW");
    await mount(h).ready;
    expect(h.host.fail).not.toHaveBeenCalled();
    expect(h.host.send.mock.calls.map(([body]) => body.type)).toEqual(["SIZE", "READY", "PREVIEW_DONE"]);
    expect(h.host.send).toHaveBeenCalledWith({ type: "SIZE", width: 390, height: 220 });
    expect(h.root.dataset.purpose).toBe("PREVIEW");
    expect(h.root.querySelector("canvas")?.getAttribute("aria-label")).toContain("小猫");
    expect(h.root.querySelector("button")).toBeNull();
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
  });

  test("PLAY supports pause, zoom, ready once and replay with native controls", async () => {
    const h = setup();
    await mount(h).ready;
    const buttons = Array.from(h.root.querySelectorAll("button"));
    const [pause, replay, ready, zoom] = buttons;
    expect(buttons).toHaveLength(5);
    expect(buttons.every((button) => button.type === "button")).toBe(true);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
    pause?.click();
    expect(pause?.textContent).toBe("继续");
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(1);
    ready?.focus();
    ready?.click();
    expect(document.activeElement).toBe(pause);
    expect(ready?.disabled).toBe(true);
    expect(h.root.querySelector("output")?.textContent).toBe("正在淡出");
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(2);
    expect(pause?.textContent).toBe("暂停");
    zoom?.click();
    expect(zoom?.getAttribute("aria-pressed")).toBe("true");
    expect(zoom?.textContent).toBe("2×");
    replay?.click();
    expect(ready?.disabled).toBe(false);
    expect(pause?.textContent).toBe("暂停");
    expect(h.host.send.mock.calls.map(([body]) => body.type)).toEqual(["SIZE", "READY"]);
  });

  test.each(["PLAY", "DRAFT"] as const)(
    "%s advances its animation clock at each rate as the button cycles",
    async (purpose) => {
      const h = setup();
      const params = { template: "puppy_bus", ink: "#ffca54", speed: 120, amplitude: 90, stroke: 125 };
      const draft = `#draft=${encodeURIComponent(JSON.stringify(params))}`;
      const player = mountMotionPage(h.root, purpose === "DRAFT" ? { draft } : h.gateway, h.host, window, document);
      cleanups.push(player.close);
      const advance = vi.spyOn(DepartureMotion.prototype, "advance");
      await player.ready;

      const rate = [...h.root.querySelectorAll("footer:not([hidden]) button")].find(
        (button) => button.textContent === "倍速 1×",
      );
      if (!(rate instanceof HTMLButtonElement)) throw new Error("Missing playback rate button");
      const frame = vi.mocked(window.requestAnimationFrame);
      frame.mock.lastCall?.[0](100);
      advance.mockClear();
      frame.mock.lastCall?.[0](200);
      expect(advance).toHaveBeenNthCalledWith(1, 0.1);

      const rates = [1.5, 2, 0.5, 1];
      let now = 200;
      for (const multiplier of rates) {
        rate.click();
        expect(rate.textContent).toBe(`倍速 ${multiplier}×`);
        advance.mockClear();
        now += 100;
        frame.mock.lastCall?.[0](now);
        expect(advance.mock.calls[0]?.[0]).toBeCloseTo(multiplier / 10);
      }
      expect(h.host.send.mock.calls.map(([body]) => body.type)).toEqual(["SIZE", "READY"]);
    },
  );

  test("a late share response after closing does not fetch content or publish readiness", async () => {
    const h = setup();
    let resolveShare: (value: PlayShareContext) => void = () => {
      throw new Error("Share not pending");
    };
    h.gateway.share = () =>
      new Promise((resolve) => {
        resolveShare = resolve;
      });
    const player = mount(h);
    player.close();
    resolveShare(share());
    await player.ready;
    expect(h.gateway.content).not.toHaveBeenCalled();
    expect(h.host.send).not.toHaveBeenCalled();
    expect(h.host.fail).not.toHaveBeenCalled();
    expect(h.root.querySelector("canvas")).toBeNull();
  });

  test("invalid content displays a readable alert and releases all scheduling", async () => {
    const h = setup();
    h.gateway.content = async () => dataBlob("{}");
    await mount(h).ready;
    expect(h.host.fail).toHaveBeenCalledWith(expect.objectContaining({ code: "PLAYER_MOTION_INVALID" }));
    expect(h.root.querySelector('[role="alert"]')?.textContent).toContain("程序动效内容无效");
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
    expect(h.host.send).not.toHaveBeenCalled();
  });

  test("another game's share is refused before reading the original", async () => {
    const h = setup();
    h.gateway.share = async () => ({ ...share(), game: { id: "other", title: "其他" } });
    await mount(h).ready;
    expect(h.gateway.content).not.toHaveBeenCalled();
    expect(h.host.fail).toHaveBeenCalledWith(expect.objectContaining({ code: "PLAYER_WRONG_PRODUCT" }));
  });

  test("pagehide cancels the frame and removes controls and visibility listeners", async () => {
    const h = setup();
    await mount(h).ready;
    window.dispatchEvent(new Event("pagehide"));
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(1);
    const initial = vi.mocked(window.requestAnimationFrame).mock.calls.length;
    h.root.querySelectorAll("button").forEach((button) => {
      button.click();
    });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("resize"));
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(initial);
  });
});

test.each(["line_bus", "puppy_bus", "heart_bus"] as const)(
  "draws the selected %s preview without playback",
  async (template) => {
    const h = setup("PREVIEW");
    vi.mocked(h.gateway.content).mockResolvedValue(dataBlob(JSON.stringify(motionConfig(template))));
    await mount(h).ready;
    expect(h.host.fail).not.toHaveBeenCalled();
    expect(h.root.querySelector("canvas")?.getAttribute("aria-label")).toBe(motionTemplates[template].title);
    expect(h.host.send.mock.calls.map(([body]) => body.type)).toEqual(["SIZE", "READY", "PREVIEW_DONE"]);
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
  },
);

test("draft starts a live loop without share, content requests, or PREVIEW_DONE", async () => {
  const h = setup();
  const params = { template: "puppy_bus", ink: "#ffca54", speed: 120, amplitude: 90, stroke: 125 };
  const draft = `#draft=${encodeURIComponent(JSON.stringify(params))}`;
  const player = mountMotionPage(h.root, { draft }, h.host, window, document);
  cleanups.push(player.close);
  await player.ready;
  expect(h.host.fail).not.toHaveBeenCalled();
  expect(h.host.send.mock.calls.map(([body]) => body.type)).toEqual(["SIZE", "READY"]);
  expect(h.root.dataset.purpose).toBe("DRAFT");
  expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
  player.close();
  expect(window.cancelAnimationFrame).toHaveBeenCalledTimes(1);
  for (const invalid of [
    `${draft}&token=invalid`,
    "#draft=%",
    `#draft=${encodeURIComponent(JSON.stringify({ ...params, speed: 301 }))}`,
    `#draft=${encodeURIComponent(JSON.stringify({ ...params, title: "private" }))}`,
  ]) {
    const h2 = setup();
    const bad = mountMotionPage(h2.root, { draft: invalid }, h2.host, window, document);
    await bad.ready;
    expect(h2.host.fail).toHaveBeenCalledTimes(1);
    expect(h2.root.querySelector("canvas")).toBeNull();
    bad.close();
  }
});
