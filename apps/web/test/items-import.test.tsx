// 导入与风格件的详情（ADR-0042 §12）：只有 `importable` 的产品有「导入」；导入表单 metadata 在文件之前、导入键是内容的
// SHA-256、只收 GIVEN 属性；超过产品上限的文件在提交前就拦下。声明了 `media.fields` 的 JSON 原件按字段显示，图片来源
// 按位置排成图墙。
import type { components } from "@erp4/api-types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "./fixtures.ts";
import { CARD_ITEM, CARD_LADDER, itemId } from "./item-fixtures.ts";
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

const LIMIT = 1024;
const REF = {
  id: "ref",
  title: "参考图",
  description: null,
  attributes: [attribute("name", "名称"), attribute("width", "宽", { type: "INTEGER", source: "MEASURED", key: true })],
  title_attribute: "name",
  description_attribute: null,
  summary_attributes: null,
  media: {
    content: ["image/png"],
    report: null,
    max_bytes: LIMIT,
    fields: null,
    frames: null,
    waveform: null,
    loop: null,
    nine_slice: null,
  },
  sources: [],
  appearance: null,
  slot_attribute: null,
  slot_spec: null,
  importable: true,
  pending: null,
} satisfies Schemas["Product"];

const LOOK = {
  id: "look",
  title: "画风",
  description: null,
  attributes: [attribute("name", "名称")],
  title_attribute: "name",
  description_attribute: null,
  summary_attributes: null,
  media: {
    content: ["application/vnd.erp4.style+json"],
    report: null,
    max_bytes: null,
    fields: [
      { key: "description", title: "描述" },
      { key: "forbidden", title: "禁止事项" },
    ],
    frames: null,
    waveform: null,
    loop: null,
    nine_slice: null,
  },
  sources: [
    {
      role: "refs",
      title: "参考图",
      product_id: "ref",
      required: true,
      many: { min: 1, max: 8 },
      required_on_restore: true,
    },
  ],
  appearance: null,
  slot_attribute: null,
  slot_spec: null,
  importable: false,
  pending: null,
} satisfies Schemas["Product"];

const refSummary = (n: number, title: string) => ({
  id: itemId(n),
  product_id: "ref",
  title,
  grade: "UNGRADED",
  recommended: false,
  thumbnail: { item_id: itemId(n) },
  deleted_at: null,
  purged: false as const,
});

const IMPORTED = {
  ...CARD_ITEM,
  ...refSummary(40, "猫"),
  attributes: { name: "猫", width: 2 },
  media_type: "image/png",
  producer_job_id: null,
  content: { sha256: "a".repeat(64), size_bytes: 3, media_type: "image/png" },
} satisfies Schemas["Item"];

const LOOK_ITEM = {
  ...CARD_ITEM,
  id: itemId(50),
  product_id: "look",
  title: "暖色",
  thumbnail: { item_id: itemId(42) },
  attributes: { name: "暖色" },
  media_type: "application/vnd.erp4.style+json",
  content: { sha256: "b".repeat(64), size_bytes: 40, media_type: "application/vnd.erp4.style+json" },
  // Given out of order: the wall follows the positions.
  sources: [
    { role: "refs", position: 1, item: refSummary(41, "第二张"), missing: false },
    { role: "refs", position: 0, item: refSummary(42, "第一张"), missing: false },
  ],
} satisfies Schemas["Item"];

/**
 * The parts of a multipart body, in order (name and text). Read by hand: in jsdom, undici's `formData()` builds its
 * files with the global File, which jsdom replaced, and refuses them; and a jsdom File's bytes and name do not survive
 * undici's serialisation, so the file is checked through the import key (its digest, taken before sending).
 */
function partsOf(contentType: string, body: string): { name: string; body: string }[] {
  const boundary = /boundary=(.+)$/.exec(contentType)?.[1];
  if (boundary === undefined) throw new Error(`not multipart: ${contentType}`);
  return body
    .split(`--${boundary}`)
    .slice(1, -1)
    .map((part) => {
      const [head = "", ...rest] = part.replace(/^\r\n/, "").split("\r\n\r\n");
      const name = /name="([^"]+)"/.exec(head)?.[1];
      if (name === undefined) throw new Error(`a part without a name: ${head}`);
      return {
        name,
        filename: /filename="([^"]+)"/.exec(head)?.[1] ?? null,
        body: rest.join("\r\n\r\n").replace(/\r\n$/, ""),
      };
    });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** What the import answers; a test may switch it to the retry of an item since put in the bin. */
let answer: { status: number; item: Schemas["Item"] };

let imports: { client: string | null; parts: string[]; metadata: unknown }[];

beforeEach(() => {
  imports = [];
  answer = { status: 201, item: IMPORTED };
  server.use(
    http.get("/api/games/card-lab/products", () => HttpResponse.json(page([REF, LOOK]))),
    http.post(/\/api\/games\/card-lab\/items:search$/, () => HttpResponse.json({ ...page([]), page_size: 50 })),
    http.post(/\/api\/games\/card-lab\/items:count$/, () => HttpResponse.json({ groups: [], total: 0 })),
    http.get("/api/games/card-lab/grade-ladders/:productId", ({ params }) =>
      HttpResponse.json({ ...CARD_LADDER, product_id: String(params.productId), source: "NONE", grades: [] }),
    ),
    http.post(/\/api\/games\/card-lab\/items:import$/, async ({ request }) => {
      const parts = partsOf(request.headers.get("content-type") ?? "", await request.text());
      imports.push({
        client: request.headers.get("x-client"),
        parts: parts.map((p) => p.name),
        metadata: JSON.parse(parts.find((p) => p.name === "metadata")?.body ?? "null"),
      });
      return HttpResponse.json(answer.item, { status: answer.status });
    }),
    http.get(`/api/games/card-lab/items/${itemId(40)}`, () => HttpResponse.json(IMPORTED)),
    http.get(`/api/games/card-lab/items/${itemId(50)}`, () => HttpResponse.json(LOOK_ITEM)),
    http.get("/api/games/card-lab/items/:id/lineage", () => HttpResponse.json({ nodes: [], edges: [] })),
    http.get(
      `/api/games/card-lab/items/${itemId(50)}/content`,
      () =>
        new HttpResponse(JSON.stringify({ description: "暖色平涂", forbidden: "", prompt_prefix: "flat" }), {
          headers: { "Content-Type": "application/vnd.erp4.style+json" },
        }),
    ),
  );
});

const pick = (dialog: HTMLElement, file: File) => {
  const input = dialog.querySelector("input[type=file]");
  if (input === null) throw new Error("no file input");
  fireEvent.change(input, { target: { files: [file] } });
};

test("导入 sends metadata before the file, a key made when the dialog opened and only GIVEN attributes", async () => {
  renderApp("/games/card-lab/items?product=ref");
  fireEvent.click(await screen.findByRole("button", { name: /导入/ }));
  const dialog = await screen.findByRole("dialog");
  pick(dialog, new File(["png"], "cat.png", { type: "image/png" }));
  fireEvent.change(within(dialog).getByLabelText("名称"), { target: { value: "猫" } });
  expect(within(dialog).queryByLabelText("宽")).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: /导\s*入/ }));
  await waitFor(() => expect(imports).toHaveLength(1));
  expect(imports[0]).toEqual({
    client: "WORKBENCH",
    parts: ["metadata", "content"],
    metadata: { product_id: "ref", attributes: { name: "猫" }, sources: [], import_key: expect.stringMatching(UUID) },
  });
  // The import dialog closes and the new item opens in the drawer.
  await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));
  expect(await within(screen.getByRole("dialog")).findByText("猫")).toBeDefined();
});

test.each([
  ["未指定", {}],
  ["否", { loopable: false }],
  ["是", { loopable: true }],
] as const)("optional audio flag %s has an unambiguous import value", async (label, expected) => {
  const audio = {
    ...REF,
    media: { ...REF.media, content: ["audio/wav"] },
    attributes: [attribute("loopable", "可循环", { type: "BOOLEAN", required: false })],
  };
  server.use(http.get("/api/games/card-lab/products", () => HttpResponse.json(page([audio]))));
  renderApp("/games/card-lab/items?product=ref");
  fireEvent.click(await screen.findByRole("button", { name: /导入/ }));
  const dialog = await screen.findByRole("dialog");
  pick(dialog, new File(["wav"], "sample.wav", { type: "audio/wav" }));
  const choice = (name: string) => within(dialog).getByRole("radio", { name });
  expect((choice("未指定") as HTMLInputElement).checked).toBe(true);
  fireEvent.click(choice("是"));
  fireEvent.click(choice(label));
  fireEvent.click(within(dialog).getByRole("button", { name: /导\s*入/ }));
  await waitFor(() => expect(imports).toHaveLength(1));
  expect(imports[0]?.metadata).toEqual({
    product_id: "ref",
    attributes: expected,
    sources: [],
    import_key: expect.stringMatching(UUID),
  });
});

test("a retry answering with an item now in the bin is not 已导入: it says so and keeps the dialog", async () => {
  answer = { status: 200, item: { ...IMPORTED, deleted_at: "2026-12-12T00:00:00.000Z" } };
  renderApp("/games/card-lab/items?product=ref");
  fireEvent.click(await screen.findByRole("button", { name: /导入/ }));
  const dialog = await screen.findByRole("dialog");
  pick(dialog, new File(["png"], "cat.png", { type: "image/png" }));
  fireEvent.change(within(dialog).getByLabelText("名称"), { target: { value: "猫" } });
  fireEvent.click(within(dialog).getByRole("button", { name: /导\s*入/ }));
  expect(await within(dialog).findByText("该文件对应的件在回收站")).toBeDefined();
  expect(screen.queryByText(/已导入/)).toBeNull();
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
});

test("a file over the product's limit is stopped before anything is sent; non-importable products have no 导入", async () => {
  renderApp("/games/card-lab/items?product=ref");
  fireEvent.click(await screen.findByRole("button", { name: /导入/ }));
  const dialog = await screen.findByRole("dialog");
  pick(dialog, new File(["x".repeat(LIMIT + 1)], "big.png", { type: "image/png" }));
  expect(await within(dialog).findByText(/超过这个产品的上限/)).toBeDefined();
  expect(
    within(dialog)
      .getByRole("button", { name: /导\s*入/ })
      .hasAttribute("disabled"),
  ).toBe(true);
  fireEvent.click(within(dialog).getByRole("button", { name: /取\s*消/ }));
  fireEvent.click(await screen.findByRole("button", { name: "画风" }));
  await screen.findByText(/还没有画风/);
  expect(screen.queryByRole("button", { name: /导入/ })).toBeNull();
  expect(imports).toEqual([]);
});

test("a style's detail shows its fields, not raw JSON, and its reference images as a wall in position order", async () => {
  renderApp(`/games/card-lab/items?product=look&open=item:${itemId(50)}`);
  const original = within(await screen.findByRole("region", { name: "原件" }));
  expect(await original.findByText("暖色平涂")).toBeDefined();
  expect(original.getByText("禁止事项")).toBeDefined();
  expect(original.getByText("（空）")).toBeDefined();
  expect(original.queryByText(/prompt_prefix/)).toBeNull();
  const wall = within(original.getByRole("group", { name: "参考图" }));
  expect(wall.getAllByRole("img").map((img) => img.getAttribute("alt"))).toEqual(["第一张", "第二张"]);
  expect(wall.getAllByRole("img")[0]?.getAttribute("src")).toBe(`/api/games/card-lab/items/${itemId(42)}/content`);
});

// jsdom 文件在 undici 序列化时丢失媒体类型，此处在 FormData 的实际接缝读文件。
afterEach(() => vi.restoreAllMocks());

test.each([
  ["coach.glb", "", "model/gltf-binary"],
  ["coach.GLB", "application/octet-stream", "model/gltf-binary"],
  ["coach.glb", "model/gltf-binary", "model/gltf-binary"],
  ["recipe.json", "", "application/json"],
  ["recipe.json", "application/octet-stream", "application/json"],
])("imports %s with browser type '%s' using the declared media type", async (name, browserType, mediaType) => {
  const model = mediaType === "model/gltf-binary";
  const original = model ? "original bytes" : '{"data":"cat"}';
  const imported = {
    ...IMPORTED,
    media_type: mediaType,
    content: { ...IMPORTED.content, media_type: mediaType, size_bytes: original.length },
  };
  answer = { status: 201, item: imported };
  const itemPath = `/api/games/card-lab/items/${imported.id}`;
  server.use(
    http.get("/api/games/card-lab/products", () =>
      HttpResponse.json(page([{ ...REF, media: { ...REF.media, content: [mediaType] } }])),
    ),
    http.get(itemPath, () => HttpResponse.json(imported)),
    model
      ? http.get(`${itemPath}/renders`, () =>
          HttpResponse.json({ items: [], page: 1, page_size: 12, total: 0, cover_id: null }),
        )
      : http.get(`${itemPath}/content`, () => new HttpResponse(original, { headers: { "Content-Type": mediaType } })),
  );
  const append = vi.spyOn(FormData.prototype, "append");
  renderApp("/games/card-lab/items?product=ref");
  fireEvent.click(await screen.findByRole("button", { name: /导入/ }));
  const dialog = await screen.findByRole("dialog");
  const extension = name.toLowerCase().endsWith(".glb") ? ".glb" : ".json";
  expect(dialog.querySelector("input[type=file]")?.getAttribute("accept")?.split(",")).toContain(extension);
  expect(dialog.textContent).toContain(extension);
  pick(dialog, new File([original], name, { type: browserType, lastModified: 123 }));
  fireEvent.change(within(dialog).getByLabelText("名称"), { target: { value: "猫" } });
  fireEvent.click(within(dialog).getByRole("button", { name: /导\s*入/ }));
  await waitFor(() => expect(imports).toHaveLength(1));
  const file = append.mock.calls.find(([field]) => field === "content")?.[1] as File;
  expect(file).toMatchObject({ name, type: mediaType, size: 14, lastModified: 123 });
  const text = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
  expect(text).toBe(original);
  // 导入会自动打开件详情，等相应的原件或空渲染列表就绪再结束。
  if (model) expect(await screen.findByRole("button", { name: "生成默认预览" })).toBeDefined();
  else expect(await screen.findByText(/"data":\s*"cat"/)).toBeDefined();
});

test("a conflicting GLB media type reaches the server and its error stays visible", async () => {
  server.use(
    http.get("/api/games/card-lab/products", () =>
      HttpResponse.json(page([{ ...REF, media: { ...REF.media, content: ["model/gltf-binary"] } }])),
    ),
    http.post(/\/api\/games\/card-lab\/items:import$/, () =>
      HttpResponse.json({ code: "ITEM_MEDIA_INVALID", title: "文件类型与产品声明不符", status: 422 }, { status: 422 }),
    ),
  );
  const append = vi.spyOn(FormData.prototype, "append");
  renderApp("/games/card-lab/items?product=ref");
  fireEvent.click(await screen.findByRole("button", { name: /导入/ }));
  const dialog = await screen.findByRole("dialog");
  pick(dialog, new File(["fake GLB"], "coach.glb", { type: "text/plain" }));
  fireEvent.change(within(dialog).getByLabelText("名称"), { target: { value: "猫" } });
  fireEvent.click(within(dialog).getByRole("button", { name: /导\s*入/ }));
  expect(await within(dialog).findByText("文件类型与产品声明不符")).toBeDefined();
  expect(append.mock.calls.find(([field]) => field === "content")?.[1]).toMatchObject({ type: "text/plain" });
});

test("an undeclared GLB MIME is not inferred for another product", async () => {
  const append = vi.spyOn(FormData.prototype, "append");
  renderApp("/games/card-lab/items?product=ref");
  fireEvent.click(await screen.findByRole("button", { name: /导入/ }));
  const dialog = await screen.findByRole("dialog");
  expect(dialog.querySelector("input[type=file]")?.getAttribute("accept")).toBe("image/png");
  pick(dialog, new File(["fake GLB"], "coach.glb", { type: "application/octet-stream" }));
  fireEvent.change(within(dialog).getByLabelText("名称"), { target: { value: "猫" } });
  fireEvent.click(within(dialog).getByRole("button", { name: /导\s*入/ }));
  await waitFor(() => expect(imports).toHaveLength(1));
  expect(append.mock.calls.find(([field]) => field === "content")?.[1]).toMatchObject({
    type: "application/octet-stream",
  });
});
