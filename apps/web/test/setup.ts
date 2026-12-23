import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect } from "vitest";
import { server } from "./msw.ts";
import { clearQueryClients } from "./query-clients.ts";
import { warmUpAntd } from "./warm-up.tsx";

// jsdom has no matchMedia; antd's responsive grid and Menu read it.
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
});

// jsdom does not implement scrolling; the router restores scroll positions on navigation.
Object.defineProperty(window, "scrollTo", { writable: true, value: () => {} });

// jsdom has no ResizeObserver; antd's Tabs observe their bar. Layout is not tested here (Playwright checks it).
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(window, "ResizeObserver", { writable: true, value: NoResizeObserver });

// jsdom's Blob (and File) has no stream(), which fetch needs to send a multipart body with a file (the import form).
if (Blob.prototype.stream === undefined)
  Object.defineProperty(Blob.prototype, "stream", {
    writable: true,
    value(this: Blob) {
      return new ReadableStream<Uint8Array>({
        start: async (controller) => {
          controller.enqueue(new Uint8Array(await this.arrayBuffer()));
          controller.close();
        },
      });
    },
  });

// React Query 会接管 fetch 拒绝，必须在用例结束时单独核对未处理请求。
const unhandledFrames: string[] = [];

beforeAll(() => {
  server.listen({
    onUnhandledFrame({ frame }) {
      // 同步登记，避免读请求体跨过清理时机。诊断只留方法和路径。
      const data = frame.data;
      const request = data && typeof data === "object" && "request" in data ? data.request : undefined;
      const message =
        request instanceof Request
          ? `Unhandled request: ${request.method} ${new URL(request.url).pathname}`
          : `Unhandled network frame: ${frame.protocol}`;
      unhandledFrames.push(message);
      throw new Error(message);
    },
  });
  warmUpAntd();
});
afterEach(async () => {
  cleanup();
  await clearQueryClients();
  server.resetHandlers();
  localStorage.clear();
  expect(unhandledFrames.splice(0)).toEqual([]);
});
afterAll(() => {
  server.close();
  expect(unhandledFrames).toEqual([]);
});
