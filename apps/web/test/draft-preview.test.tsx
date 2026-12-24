import type { RJSFSchema } from "@rjsf/utils";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { draftPayload, draftPreviewOf, draftUrl } from "../src/components/params-form/draft-preview.ts";
import { DRAFT_PREVIEW_DELAY_MS, ProductionPreview } from "../src/pages/production-new/draft-preview.tsx";

const query = vi.hoisted(() => ({
  value: {
    isPending: false,
    isError: false,
    data: { items: [{ id: "sample_view", product_ids: ["sample"], uses: ["PLAY"], entry: "sample.html" }] },
  },
}));
vi.mock("../src/api/queries/play.ts", () => ({ usePlayers: () => query.value }));
vi.mock("../src/components/play/play-host.tsx", () => ({
  PlayHost: ({ src }: { src: string }) => <iframe title="草稿预览" src={src} />,
}));

const schema = {
  type: "object",
  properties: {
    template: {
      type: "string",
      enum: ["simple", "fancy"],
      "x-draft-preview": { player: "sample_view", fields: ["template", "ink", "speed"] },
    },
    ink: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" },
    speed: { type: "integer", minimum: 50, maximum: 150, multipleOf: 5 },
    title: { type: "string" },
  },
} as RJSFSchema;
const params = { template: "simple", ink: "#ffffff", speed: 100, title: "private title" };
const fields = ["template", "ink", "speed"];

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("declared preview selects only scalar fields and refuses invalid values or ambiguous declarations", () => {
  expect(draftPreviewOf(schema)).toEqual({ player: "sample_view", fields });
  expect(JSON.parse(draftPayload(schema, fields, params) ?? "null")).toEqual({
    template: "simple",
    ink: "#ffffff",
    speed: 100,
  });
  for (const change of [{ speed: 51 }, { speed: Infinity }, { ink: "#fff" }, { ink: {} }, { template: "other" }])
    expect(draftPayload(schema, fields, { ...params, ...change })).toBeNull();
  expect(draftPreviewOf({ type: "object", properties: {} })).toBeNull();
  expect(() =>
    draftPreviewOf({
      ...schema,
      properties: { ...schema.properties, duplicate: schema.properties?.template ?? false },
    }),
  ).toThrow(/声明无效/);
  expect(() =>
    draftPreviewOf({
      type: "object",
      properties: {
        a: { "x-draft-preview": { player: "sample_view", fields: ["missing"] } },
      } as RJSFSchema["properties"],
    }),
  ).toThrow(/声明无效/);
});

test("draft URLs reject external, encoded and traversal player entries", () => {
  expect(draftUrl("a/b", "preview/sample.html", "{}")).toBe("/players/a%2Fb/preview/sample.html#draft=%7B%7D");
  for (const entry of ["https://x/a.html", "//x/a.html", "../a.html", "a.html#token=x", "a%2fb.html", "a\\b.html"])
    expect(() => draftUrl("g", entry, "{}")).toThrow(/入口无效/);
});

test("only the latest valid draft is loaded after typing stops, and invalid input removes the previous preview", async () => {
  vi.useFakeTimers();
  const view = render(<ProductionPreview gameId="g" productId="sample" schema={schema} params={params} />);
  const frame = () => screen.queryByTitle("草稿预览");
  expect(frame()?.getAttribute("src")).not.toContain("private");
  view.rerender(<ProductionPreview gameId="g" productId="sample" schema={schema} params={{ ...params, speed: 125 }} />);
  expect(frame()).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(DRAFT_PREVIEW_DELAY_MS - 1));
  view.rerender(<ProductionPreview gameId="g" productId="sample" schema={schema} params={{ ...params, speed: 150 }} />);
  await act(() => vi.advanceTimersByTimeAsync(DRAFT_PREVIEW_DELAY_MS));
  expect(decodeURIComponent(frame()?.getAttribute("src") ?? "")).toContain('"speed":150');
  view.rerender(<ProductionPreview gameId="g" productId="sample" schema={schema} params={{ ...params, ink: "red" }} />);
  expect(frame()).toBeNull();
  expect(screen.getByText("填写有效的预览参数后查看效果")).toBeDefined();
});

test("a player for another product cannot receive draft parameters", () => {
  render(<ProductionPreview gameId="g" productId="other" schema={schema} params={params} />);
  expect(screen.queryByTitle("草稿预览")).toBeNull();
  expect(screen.getByText("没有匹配当前产品的生产预览器")).toBeDefined();
});

test("draft delivery follows the declared constraints without sending them to the player", () => {
  const tagged = structuredClone(schema);
  const template = tagged.properties?.template as RJSFSchema;
  template["x-draft-preview"] = {
    player: "sample_view",
    fields,
    delivery: {
      type: "object",
      properties: { template: { const: "simple" }, speed: { const: 100 } },
    },
  };
  const view = render(<ProductionPreview gameId="g" productId="sample" schema={tagged} params={params} />);
  expect(screen.getByText("符合当前交付合同")).toBeDefined();
  expect(screen.getByTitle("草稿预览").getAttribute("src")).not.toContain("delivery");
  view.rerender(<ProductionPreview gameId="g" productId="sample" schema={tagged} params={{ ...params, speed: 115 }} />);
  expect(screen.getByText("仅储备")).toBeDefined();
  view.rerender(<ProductionPreview gameId="g" productId="sample" schema={tagged} params={{ ...params, ink: "bad" }} />);
  expect(screen.queryByText("仅储备")).toBeNull();
});
