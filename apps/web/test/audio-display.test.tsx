// 音频件的描述与展示（ADR-0042 §4、§12）：抽屉标题下的描述、关键属性条、原件区「波形 | 声谱」页签（声谱取报告里标为
// SPECTROGRAM 的热力图，没有则置灰并说明原因）、卡片的分类标签与描述次要文字、循环开关取 `media.loop`。
import type { components } from "@erp4/api-types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeAll, beforeEach, expect, test } from "vitest";
import { defaultLoop, descriptionOf, spectrogramOf } from "../src/lib/audio.ts";
import { page } from "./fixtures.ts";
import { CARD_ITEM, CARD_LADDER, cardRow, itemId } from "./item-fixtures.ts";
import { stubMedia } from "./media.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

// 声谱页签的热力图经 chart-lazy 懒加载 echarts，冷加载在负载高时会超过 findBy 的等待窗口：开跑前先加载一次（同 report-heatmap）。
beforeAll(async () => {
  await import("../src/components/report/chart-view.tsx");
});

type Schemas = components["schemas"];
type Doc = Schemas["ReportDocument"];

const attribute = (name: string, title: string, extra: Partial<Schemas["AttributeDeclaration"]> = {}) =>
  ({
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
  }) satisfies Schemas["AttributeDeclaration"];

const SOUND = {
  id: "sound",
  title: "音效",
  description: null,
  attributes: [
    attribute("name", "名称"),
    attribute("description", "描述"),
    attribute("category", "分类", {
      type: "ENUM",
      enum_values: [{ value: "toys", title: "玩具（TOYS）" }],
      key: true,
    }),
    attribute("loopable", "可循环", { type: "BOOLEAN", key: true }),
    attribute("bpm", "速度（BPM）", { type: "INTEGER", required: false, key: true }),
  ],
  title_attribute: "name",
  description_attribute: "description",
  summary_attributes: null,
  media: {
    content: ["audio/wav"],
    report: ["application/vnd.erp4.report+json"],
    max_bytes: null,
    fields: null,
    frames: null,
    waveform: null,
    loop: "loopable",
    nine_slice: null,
  },
  sources: [],
  appearance: { icon: "SOUND", color: "CYAN" },
  slot_attribute: null,
  slot_spec: null,
  importable: false,
  pending: null,
} satisfies Schemas["Product"];

const REPORT_TYPE = "application/vnd.erp4.report+json";
const HEAT = {
  kind: "HEATMAP",
  title: "声谱",
  summary: "最强的频带约 440 Hz；高于 2000 Hz 基本没有能量",
  view: "SPECTROGRAM",
  x: { title: "时间（ms）", bins: [10, 20] },
  y: { title: "频率（Hz）", bins: [100, 1000] },
  z: [
    [-10, -20],
    [-30, -40],
  ],
  z_range: { min: -90, max: 0, unit: "dB" },
} as const;
const WITH_SPECTROGRAM: Doc = {
  blocks: [{ kind: "SECTION", title: "声谱", collapsed: true, blocks: [HEAT] }],
} as unknown as Doc;
const WITHOUT_SPECTROGRAM: Doc = { blocks: [{ kind: "LIST", entries: ["旧报告"] }] } as unknown as Doc;

const row = (n: number, attributes: Record<string, unknown>): Schemas["ItemRow"] => ({
  ...cardRow(n, String(attributes.name), { element: "fire", rarity: "epic", cost: 1, power: 1 }),
  product_id: "sound",
  attributes: attributes as Schemas["ItemRow"]["attributes"],
  media_type: "audio/wav",
});

const MADE = row(1, {
  name: "小人上车",
  description: "一声短促圆润的下行啵",
  category: "toys",
  loopable: true,
});
const IMPORTED = row(2, { name: "导入音", description: "导入的参考", category: "toys", loopable: false });
const OLD = row(3, { name: "旧件", description: "旧件说明", category: "toys", loopable: false, bpm: 120 });
const ROWS = [MADE, IMPORTED, OLD];

beforeEach(() => {
  stubMedia();
  server.use(
    http.get("/api/games/card-lab/products", () => HttpResponse.json(page([SOUND]))),
    http.post(/\/api\/games\/card-lab\/items:search$/, async ({ request }) => {
      const body = (await request.json()) as { id?: string[] };
      const rows = ROWS.filter((r) => body.id === undefined || body.id.includes(r.id));
      return HttpResponse.json({ ...page(rows), page_size: 50 });
    }),
    http.post(/\/api\/games\/card-lab\/items:count$/, () => HttpResponse.json({ groups: [], total: 3 })),
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json({ ...CARD_LADDER, product_id: String(params.productId), source: "NONE", grades: [] }),
    ),
    http.get("/api/games/card-lab/items/:id", ({ params }) => {
      const found = ROWS.find((r) => r.id === params.id);
      if (found === undefined) return HttpResponse.json({ title: "no" }, { status: 404 });
      return HttpResponse.json({
        ...CARD_ITEM,
        ...found,
        // 导入的参考没有报告；旧件的报告里没有声谱。
        report: found.id === IMPORTED.id ? null : { sha256: "b".repeat(64), size_bytes: 120, media_type: REPORT_TYPE },
        content: { sha256: "e".repeat(64), size_bytes: 10, media_type: "audio/wav" },
      });
    }),
    http.get("/api/games/card-lab/items/:id/lineage", () => HttpResponse.json({ nodes: [], edges: [] })),
    http.get("/api/games/card-lab/items/:id/report", ({ params }) =>
      HttpResponse.json(params.id === OLD.id ? WITHOUT_SPECTROGRAM : WITH_SPECTROGRAM, {
        headers: { "Content-Type": REPORT_TYPE },
      }),
    ),
  );
});

const drawerOf = async (n: number) => {
  renderApp(`/games/card-lab/items?open=item:${itemId(n)}`);
  return within(await screen.findByRole("dialog"));
};

test("the drawer shows the description under the title and the key attributes, leaving out the optional ones not given", async () => {
  const dialog = await drawerOf(1);
  expect((await dialog.findByLabelText("描述")).textContent).toBe("一声短促圆润的下行啵");
  const keys = within(await dialog.findByRole("list", { name: "关键属性" }));
  expect(keys.getByText("分类")).toBeTruthy();
  expect(keys.getByText("可循环")).toBeTruthy();
  expect(keys.queryByText("速度（BPM）")).toBeNull();
});

test("a given optional key attribute takes its place in the strip", async () => {
  const dialog = await drawerOf(3);
  const keys = within(await dialog.findByRole("list", { name: "关键属性" }));
  expect(keys.getByText("速度（BPM）")).toBeTruthy();
});

test("the original has tabs 波形 and 声谱; the spectrogram tab draws the report's heatmap", async () => {
  const dialog = await drawerOf(1);
  const original = within(await dialog.findByRole("region", { name: "原件" }));
  const tab = await original.findByRole("tab", { name: "声谱" });
  await waitFor(() => expect(tab.getAttribute("aria-disabled")).not.toBe("true"));
  fireEvent.click(tab);
  const figure = await screen.findByLabelText(/最强的频带约 440 Hz/);
  expect(figure.querySelector("svg")).not.toBeNull();
});

test("the loop switch starts as the product's media.loop attribute says", async () => {
  const dialog = await drawerOf(1);
  const original = within(await dialog.findByRole("region", { name: "原件" }));
  expect((await original.findByRole("switch", { name: "循环" })).getAttribute("aria-checked")).toBe("true");
});

test("an item without a report has the spectrogram tab greyed out, with the reason", async () => {
  const dialog = await drawerOf(2);
  const original = within(await dialog.findByRole("region", { name: "原件" }));
  const tab = await original.findByRole("tab", { name: "声谱" });
  expect(tab.getAttribute("aria-disabled")).toBe("true");
  expect(original.getByText(/这件没有报告/)).toBeTruthy();
});

test("a report without a spectrogram block (an older item) greys the tab out and says why", async () => {
  const dialog = await drawerOf(3);
  const original = within(await dialog.findByRole("region", { name: "原件" }));
  await waitFor(() => expect(original.getByText(/报告里没有声谱/)).toBeTruthy());
  expect(original.getByRole("tab", { name: "声谱" }).getAttribute("aria-disabled")).toBe("true");
});

test("cards show the category as the tag and the description as the secondary text", async () => {
  renderApp("/games/card-lab/items?view=card");
  expect(await screen.findByText("一声短促圆润的下行啵")).toBeTruthy();
  expect(screen.getAllByText("玩具（TOYS）").length).toBeGreaterThan(0);
});

test("the helpers read the declaration, not product names", () => {
  expect(descriptionOf(SOUND, { description: "x" })).toBe("x");
  expect(descriptionOf(SOUND, { description: "" })).toBeNull();
  expect(descriptionOf({ ...SOUND, description_attribute: null }, { description: "x" })).toBeNull();
  expect(defaultLoop(SOUND, { loopable: true })).toBe(true);
  expect(defaultLoop({ ...SOUND, media: { ...SOUND.media, loop: null } }, { loopable: true })).toBe(false);
  expect(spectrogramOf(WITH_SPECTROGRAM)?.view).toBe("SPECTROGRAM");
  expect(spectrogramOf(WITHOUT_SPECTROGRAM)).toBeNull();
});
