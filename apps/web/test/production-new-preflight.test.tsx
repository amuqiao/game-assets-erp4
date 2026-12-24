import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createQueryClient } from "../src/app/app.tsx";
import { usePreflight } from "../src/pages/production-new/preflight.tsx";
import { server } from "./msw.ts";
import { trackQueryClient } from "./query-clients.ts";

const plan = {
  tool: "check",
  input: "artwork",
  bytes: "png_base64",
  fields: ["spec", "mechanisms", "seed"],
  rows: "entries",
};
const schema = {
  type: "object" as const,
  required: ["seed", "entries"],
  properties: {
    entries: { type: "array" as const, items: { type: "object" as const, required: ["artwork", "spec"] } },
  },
};
const sent: Record<string, unknown>[] = [];
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  sent.length = 0;
  server.use(
    http.get("/api/games/g/items/:id/content", () => HttpResponse.arrayBuffer(new Uint8Array([1]).buffer)),
    http.post("/api/games/g/tools/check:call", async ({ request }) => {
      const { input } = (await request.json()) as { input: Record<string, unknown> };
      sent.push(input);
      return HttpResponse.json({
        output: {
          ok: input.spec !== "bad",
          summary: input.spec === "bad" ? "要求冲突" : "可以生产",
          resolved_seed: input.seed ?? 55,
        },
      });
    }),
  );
});
afterEach(() => vi.useRealTimers());
function wrapper({ children }: { children: ReactNode }) {
  const client = createQueryClient();
  trackQueryClient(client);
  client.setDefaultOptions({ queries: { retry: false } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
const advance = () => act(() => vi.advanceTimersByTimeAsync(400));
test("batch preflight checks each row with its original index and preserves explicit zero seeds", async () => {
  const params = {
    seed: 0,
    entries: [
      { artwork: "a", spec: "normal", seed: 0 },
      { artwork: "b", spec: "bad" },
    ],
  };
  const { result } = renderHook(() => usePreflight("g", plan, params, schema), { wrapper });
  await advance();
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[0]).toMatchObject({ batch: { seed: 0, index: 0 }, seed: 0 });
  expect(sent[1]).toMatchObject({ batch: { seed: 0, index: 1 } });
  await waitFor(() => expect(result.current.blocked).toBe(true));
  render(result.current.view);
  expect(await screen.findByText("第 2 项 · 生产要求冲突")).toBeDefined();
});
test("a changed or reordered batch cannot use a previous successful preflight", async () => {
  const params = {
    seed: 1,
    entries: [
      { artwork: "a", spec: "normal" },
      { artwork: "b", spec: "normal" },
    ],
  };
  const { result, rerender } = renderHook(({ value }) => usePreflight("g", plan, value, schema), {
    wrapper,
    initialProps: { value: params },
  });
  await advance();
  await waitFor(() => expect(result.current.blocked).toBe(false));
  const changed = { ...params, entries: [...params.entries].reverse() };
  expect(result.current.matches?.(changed)).toBe(false);
  rerender({ value: changed });
  expect(result.current.blocked).toBe(true);
  await advance();
  await waitFor(() => expect(result.current.blocked).toBe(false));
  expect(sent).toHaveLength(4);
});

test("preflight matches ignore object key order and unrelated fields", async () => {
  const params = { seed: 0, count: 1, entries: [{ artwork: "a", spec: { name: "normal", count: 2 }, seed: 0 }] };
  const { result } = renderHook(() => usePreflight("g", plan, params, schema), { wrapper });
  await advance();
  await waitFor(() => expect(result.current.blocked).toBe(false));
  expect(
    result.current.matches?.({
      entries: [{ spec: { count: 2, name: "normal" }, seed: 0, artwork: "a" }],
      count: 2,
      seed: 0,
    }),
  ).toBe(true);
});
