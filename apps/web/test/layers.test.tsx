// 分层皮肤图的预览（ADR-0042 §12，M11 阶段 2a+）：产品声明了 `media.frames.layers` 时件详情显示「分层 / 原图」；叠加按
// 着色约定实时上色（shade × 颜色 → 滤色高光 → detail 盖上），细节不变色、黑色上色仍有高光；黑白红一键并排；锚点标在帧上，
// 可选锚点作转轴旋转。jsdom 不加载图片也没有 canvas：替换 `Image` 与 `getContext`，像素直接给。
import type { components } from "@erp4/api-types";
import { fireEvent, screen, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { composeInto } from "../src/lib/layers.ts";
import { page } from "./fixtures.ts";
import { CARD_ITEM, CARD_LADDER, itemId } from "./item-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

type Schemas = components["schemas"];

const list = (name: string, title: string) => ({
  name,
  title,
  type: "LIST" as const,
  item_type: "STRING" as const,
  constraints: {},
  enum_values: null,
  required: false,
  source: "GIVEN" as const,
  unit: null,
  description: null,
  key: false,
});

const SKIN = {
  id: "skin",
  title: "皮肤图",
  description: null,
  attributes: [
    { ...list("slot", "目标槽"), type: "STRING", item_type: null, required: true },
    { ...list("frames", "帧数"), type: "INTEGER", item_type: null, required: true },
    list("layers", "层"),
    list("anchors", "锚点"),
  ],
  title_attribute: "slot",
  description_attribute: null,
  summary_attributes: null,
  media: {
    content: ["image/png"],
    report: null,
    max_bytes: null,
    fields: null,
    frames: { count: "frames", labels: null, layers: "layers", anchors: "anchors" },
    waveform: null,
    loop: null,
    nine_slice: null,
  },
  sources: [],
  appearance: null,
  slot_attribute: null,
  slot_spec: null,
  importable: false,
  pending: null,
} satisfies Schemas["Product"];

const DOOR = {
  ...CARD_ITEM,
  id: itemId(70),
  product_id: "skin",
  title: "bus.door.l",
  thumbnail: { item_id: itemId(70) },
  attributes: {
    slot: "bus.door.l",
    frames: 1,
    layers: ["shade", "detail", "highlight"],
    anchors: ["hinge@0,0.5"],
  },
  media_type: "image/png",
  content: { sha256: "d".repeat(64), size_bytes: 10, media_type: "image/png" },
} satisfies Schemas["Item"];

/**
 * A 2 × 2 frame, three layers stacked (2 × 6): pixel (0,0) is fully tinted (shade 255); pixel (1,0) is a blue window
 * (detail); pixel (0,1) is shade 0 with a half highlight; pixel (1,1) is empty.
 */
const ATLAS = new Uint8ClampedArray(2 * 6 * 4);
const put = (x: number, y: number, rgba: number[]) => ATLAS.set(rgba, (y * 2 + x) * 4);
put(0, 0, [255, 255, 255, 255]);
put(0, 1, [0, 0, 0, 255]);
put(1, 2, [30, 60, 230, 255]);
put(0, 5, [255, 255, 255, 128]);

class LoadedImage {
  onload: (() => void) | null = null;
  naturalWidth = 2;
  naturalHeight = 6;
  set src(_: string) {
    queueMicrotask(() => this.onload?.());
  }
}

/** Each canvas's last `putImageData` pixels, by the canvas element. */
const painted = new Map<HTMLCanvasElement, Uint8ClampedArray>();

beforeEach(() => {
  painted.clear();
  vi.stubGlobal("Image", LoadedImage);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return {
      drawImage: () => undefined,
      getImageData: () => ({ data: ATLAS }),
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (image: { data: Uint8ClampedArray }) => painted.set(this, image.data),
    } as unknown as CanvasRenderingContext2D;
  } as never);
  server.use(
    http.get("/api/games/card-lab/products", () => HttpResponse.json(page([SKIN]))),
    http.post(/\/api\/games\/card-lab\/items:search$/, () => HttpResponse.json({ ...page([]), page_size: 50 })),
    http.post(/\/api\/games\/card-lab\/items:count$/, () => HttpResponse.json({ groups: [], total: 0 })),
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json({ ...CARD_LADDER, product_id: String(params.productId), source: "NONE", grades: [] }),
    ),
    http.get(`/api/games/card-lab/items/${DOOR.id}`, () => HttpResponse.json(DOOR)),
    http.get("/api/games/card-lab/items/:id/lineage", () => HttpResponse.json({ nodes: [], edges: [] })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const pixelsOf = (label: string) => {
  const data = painted.get(screen.getByRole("img", { name: label }) as HTMLCanvasElement);
  if (data === undefined) throw new Error(`${label} not painted`);
  return [0, 1, 2, 3].map((p) => [...data.subarray(p * 4, p * 4 + 4)]);
};

test("composeInto: a mid color multiplies shade, the highlight screens, detail stays as drawn", () => {
  const layer = (rgba: number[][]) => ({ width: 2, height: 1, data: new Uint8ClampedArray(rgba.flat()) });
  const out = new Uint8ClampedArray(8);
  composeInto(
    out,
    layer([
      [128, 128, 128, 255],
      [0, 0, 0, 0],
    ]),
    layer([
      [0, 0, 0, 0],
      [10, 20, 30, 255],
    ]),
    layer([
      [255, 255, 255, 0],
      [0, 0, 0, 0],
    ]),
    [200, 100, 0],
  );
  expect([...out]).toEqual([100, 50, 0, 255, 10, 20, 30, 255]);
});

test("a layered skin composes with any color; detail keeps its color; a black tint keeps the highlight", async () => {
  renderApp(`/games/card-lab/items?product=skin&open=item:${DOOR.id}`);
  const original = within(await screen.findByRole("region", { name: "原件" }));
  expect(original.getByRole("tab", { name: "分层" })).toBeDefined();
  expect(original.queryByRole("tab", { name: "播放" })).toBeNull();
  await original.findByRole("img", { name: "bus.door.l #e53935" });
  const red = pixelsOf("bus.door.l #e53935");
  expect(red[0]).toEqual([229, 57, 53, 255]);
  expect(red[1]).toEqual([30, 60, 230, 255]);
  fireEvent.click(original.getByRole("button", { name: "上色 黑" }));
  const black = pixelsOf("bus.door.l #000000");
  // Black is lifted by the shade (volume), not multiplied to flat black.
  expect(black[0]).toEqual([42, 42, 42, 255]);
  expect(black[1]).toEqual([30, 60, 230, 255]);
  expect(black[2]).toEqual([128, 128, 128, 255]);
  expect(black[3]?.[3]).toBe(0);
  fireEvent.click(original.getByRole("switch", { name: "黑白红对比" }));
  for (const title of ["黑", "白", "红"])
    expect(original.getByRole("img", { name: `bus.door.l ${title}` })).toBeDefined();
  // A single layer is shown as stored.
  fireEvent.click(original.getByText("detail"));
  expect(pixelsOf("bus.door.l detail")[1]).toEqual([30, 60, 230, 255]);
});

test("anchors are marked on the frame, and the part turns about the chosen anchor", async () => {
  renderApp(`/games/card-lab/items?product=skin&open=item:${DOOR.id}`);
  const original = within(await screen.findByRole("region", { name: "原件" }));
  const marker = await original.findByRole("img", { name: "锚点 hinge" });
  expect([marker.style.left, marker.style.top]).toEqual(["0%", "50%"]);
  const handle = original.getByRole("slider", { name: "角度" });
  fireEvent.keyDown(handle, { key: "ArrowRight", keyCode: 39, which: 39 });
  const turned = marker.parentElement as HTMLElement;
  expect([turned.style.transform, turned.style.transformOrigin]).toEqual(["rotate(1deg)", "0% 50%"]);
  fireEvent.click(original.getByRole("switch", { name: "锚点" }));
  expect(original.queryByRole("img", { name: "锚点 hinge" })).toBeNull();
});
