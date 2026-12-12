import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";
import { server } from "./msw.ts";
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

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
  warmUpAntd();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  localStorage.clear();
});
afterAll(() => server.close());
