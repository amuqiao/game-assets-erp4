// 横条原件的预览（ADR-0042 §12，M11 阶段 2a）：产品声明了 `media.frames` 时，件详情显示「帧 / 播放 / 原图」，帧按状态名
// 标注（没有状态名按序号），可叠基线；播放可单步、洋葱皮叠上一帧；素材库「对比」把 2–4 件横条同步并排。帧尺寸从图本身
// 量（jsdom 不加载图片，这里替换 `Image` 给出自然尺寸）。
import type { components } from "@erp4/api-types";
import { fireEvent, screen, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "./fixtures.ts";
import { CARD_ITEM, CARD_LADDER, cardRow, itemId } from "./item-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

type Schemas = components["schemas"];
type Attribute = Schemas["AttributeDeclaration"];

const attribute = (name: string, title: string, extra: Partial<Attribute> = {}): Attribute => ({
  name,
  title,
  type: "STRING",
  item_type: null,
  constraints: {},
  enum_values: null,
  required: true,
  source: "GIVEN",
  unit: null,
  description: null,
  key: false,
  ...extra,
});

const SKIN = {
  id: "skin",
  title: "皮肤图",
  description: null,
  attributes: [
    attribute("slot", "目标槽", { key: true }),
    attribute("frames", "帧数", { type: "INTEGER" }),
    attribute("states", "状态名", { type: "LIST", item_type: "STRING", required: false }),
  ],
  title_attribute: "slot",
  description_attribute: null,
  summary_attributes: null,
  media: {
    content: ["image/png"],
    report: null,
    max_bytes: null,
    fields: null,
    frames: { count: "frames", labels: "states", layers: null, anchors: null },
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

const skinItem = (n: number, title: string, attributes: Record<string, Schemas["AttributeValue"]>) =>
  ({
    ...CARD_ITEM,
    id: itemId(n),
    product_id: "skin",
    title,
    thumbnail: { item_id: itemId(n) },
    attributes: { slot: title, ...attributes },
    media_type: "image/png",
    content: { sha256: "d".repeat(64), size_bytes: 10, media_type: "image/png" },
  }) satisfies Schemas["Item"];

const BUTTON = skinItem(60, "ui.button", { frames: 3, states: ["normal", "pressed", "disabled"] });
const RUNNER = skinItem(61, "bead.run", { frames: 4 });
const rowOf = (item: ReturnType<typeof skinItem>): Schemas["ItemRow"] => ({
  ...cardRow(1, item.title, { element: "fire", rarity: "epic", cost: 1, power: 1 }),
  id: item.id,
  product_id: "skin",
  attributes: item.attributes,
  media_type: "image/png",
});

/** jsdom 不加载图片：每张图「加载」成 96 × 32（3 帧 32 × 32 或 4 帧 24 × 32）。 */
class LoadedImage {
  onload: (() => void) | null = null;
  naturalWidth = 96;
  naturalHeight = 32;
  set src(_: string) {
    queueMicrotask(() => this.onload?.());
  }
}

beforeEach(() => {
  vi.stubGlobal("Image", LoadedImage);
  server.use(
    http.get("/api/games/card-lab/products", () => HttpResponse.json(page([SKIN]))),
    http.post(/\/api\/games\/card-lab\/items:search$/, async ({ request }) => {
      const body = (await request.json()) as { id?: string[] };
      const rows = [rowOf(BUTTON), rowOf(RUNNER)].filter((row) => body.id === undefined || body.id.includes(row.id));
      return HttpResponse.json({ ...page(rows), page_size: 50 });
    }),
    http.post(/\/api\/games\/card-lab\/items:count$/, () => HttpResponse.json({ groups: [], total: 2 })),
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json({ ...CARD_LADDER, product_id: String(params.productId), source: "NONE", grades: [] }),
    ),
    http.get(`/api/games/card-lab/items/${BUTTON.id}`, () => HttpResponse.json(BUTTON)),
    http.get("/api/games/card-lab/items/:id/lineage", () => HttpResponse.json({ nodes: [], edges: [] })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a strip's detail cuts it into frames named by state, with a movable baseline", async () => {
  renderApp(`/games/card-lab/items?product=skin&open=item:${BUTTON.id}`);
  const original = within(await screen.findByRole("region", { name: "原件" }));
  expect(original.getByRole("tab", { name: "帧" })).toBeDefined();
  expect(original.getByRole("tab", { name: "播放" })).toBeDefined();
  expect(original.getByRole("tab", { name: "原图" })).toBeDefined();
  const frames = within(await original.findByRole("list", { name: "帧" }));
  expect(frames.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["normal", "pressed", "disabled"]);
  // Frame 2 is the strip shifted by one frame width (32 px at the 5× integer zoom that fits 160 px).
  expect(frames.getByRole("img", { name: "ui.button pressed" }).style.backgroundPosition).toBe("-160px 0px");
  expect(original.queryByRole("slider", { name: "基线位置" })).toBeNull();
  fireEvent.click(original.getByRole("switch", { name: "基线" }));
  expect(original.getByRole("slider", { name: "基线位置" })).toBeDefined();
});

test("the player steps frame by frame and lays the previous frame under the current as onion skin", async () => {
  renderApp(`/games/card-lab/items?product=skin&open=item:${BUTTON.id}`);
  const original = within(await screen.findByRole("region", { name: "原件" }));
  fireEvent.click(original.getByRole("tab", { name: "播放" }));
  fireEvent.click(await original.findByRole("button", { name: /暂停/ }));
  fireEvent.click(original.getByRole("button", { name: "上一帧" }));
  const shown = (await original.findByText(/第 \d \/ 3 帧/)).textContent;
  fireEvent.click(original.getByRole("button", { name: "下一帧" }));
  fireEvent.click(original.getByRole("button", { name: "下一帧" }));
  // Two steps on from wherever it stopped, around the three frames.
  const at = Number(/第 (\d)/.exec(shown ?? "")?.[1]);
  const next = ((at - 1 + 2) % 3) + 1;
  expect(
    original.getByText(new RegExp(`第 ${next} / 3 帧（${["normal", "pressed", "disabled"][next - 1]}）`)),
  ).toBeDefined();
  expect(original.queryByRole("img", { name: /^洋葱皮/ })).toBeNull();
  fireEvent.click(original.getByRole("switch", { name: "洋葱皮" }));
  const previous = ["normal", "pressed", "disabled"][(next - 2 + 3) % 3];
  expect(original.getByRole("img", { name: `洋葱皮 ${previous}` })).toBeDefined();
});

test("对比 plays the selected strips side by side above the attribute table", async () => {
  renderApp("/games/card-lab/items?product=skin");
  for (const title of ["ui.button", "bead.run"]) {
    const row = (await screen.findByText(title)).closest("tr");
    if (row === null) throw new Error(`no row ${title}`);
    fireEvent.click(within(row).getByRole("checkbox"));
  }
  fireEvent.click(
    within(await screen.findByRole("region", { name: "批量操作" })).getByRole("button", { name: /对比/ }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  expect(await dialog.findByRole("group", { name: "ui.button" })).toBeDefined();
  expect(dialog.getByRole("group", { name: "bead.run" })).toBeDefined();
  expect(dialog.getByRole("button", { name: /暂停/ })).toBeDefined();
});
