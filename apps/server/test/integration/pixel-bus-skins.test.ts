// pixel-bus 皮肤图与界面图在装配好的宿主上（PostgreSQL + MinIO，worker 在本进程，假供应商 `fake-flat`，ADR-0042 §4、
// §6）：导入一张参考图 → 画风定版 → 皮肤图生成（4 帧网格转横条）与界面图生成（3 个状态、九宫格规整）。根 Job 绑定画风的
// 参考（`style.references`），子 Job 带着参考摘要买一张网格图；件的宽、高、透明由服务端量出，帧数、帧宽、状态名是 GIVEN。
import { pixelBusGame } from "@erp4/game-pixel-bus/module";
import { decodePng, encodePng } from "@erp4/sdk/png";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

const GAME = "pixel-bus";
let harness: HostHarness;

beforeAll(async () => {
  harness = await openHostHarness({ games: [pixelBusGame] });
});

afterAll(async () => {
  await harness?.close();
});

// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely; their shapes are the OpenAPI's.
type Json = Record<string, any>;

async function call(method: "GET" | "POST" | "PUT", url: string, payload?: unknown, headers = {}) {
  const response = await harness.app.inject({
    method,
    url: `/api/games/${GAME}${url}`,
    headers: { ...HOST, ...(method === "GET" ? {} : { "x-client": "CLI" }), ...headers },
    ...(payload === undefined ? {} : { payload: payload as Json }),
  });
  const json = (response.headers["content-type"] ?? "").includes("json");
  return {
    status: response.statusCode,
    headers: response.headers,
    body: (json ? response.json() : {}) as Json,
    raw: response.rawPayload,
  };
}

async function importImage(
  product_id: string,
  attributes: Record<string, unknown>,
  bytes: Uint8Array,
  import_key: string,
) {
  const boundary = "----skins";
  const metadata = {
    product_id,
    attributes: { production_usage: "production", ...attributes },
    sources: [],
    import_key,
  };
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    ),
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="content"; filename="r.png"\r\nContent-Type: image/png\r\n\r\n`,
    ),
    Buffer.from(bytes),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return harness.app.inject({
    method: "POST",
    url: `/api/games/${GAME}/items:import`,
    headers: { ...HOST, "x-client": "CLI", "content-type": `multipart/form-data; boundary=${boundary}` },
    payload,
  });
}

async function importReference(name: string, bytes: Uint8Array): Promise<string> {
  const response = await importImage("reference_image", { name }, bytes, name);
  expect(response.statusCode, response.body).toBe(201);
  return response.json().id;
}

async function run(type: string, params: Json): Promise<Json> {
  const accepted = await call("POST", "/jobs", { type, params });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  let last: Json = {};
  await waitUntil(
    async () => {
      last = (await call("GET", `/jobs/${accepted.body.id}`)).body;
      return ["SUCCEEDED", "FAILED", "CANCELED"].includes(last.state);
    },
    60_000,
    `job ${accepted.body.id} settled`,
  );
  expect(last.state, JSON.stringify(last.failure)).toBe("SUCCEEDED");
  return last;
}

let style = "";
let reference = "";

test("imported game art keeps optional classifications and is searchable by usage and theme", async () => {
  const bytes = encodePng({ width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(255) });
  const base = { target_slot: "home.illustration", frames: 1, frame_width: 8 };
  const products = (await call("GET", "/products")).body.items as Json[];
  expect(products.find((p) => p.id === "skin_image")).toMatchObject({ title: "游戏美术图", importable: true });
  const classified = await importImage(
    "skin_image",
    { ...base, usage: "首页插画", theme: "月下果园" },
    bytes,
    "art-classified",
  );
  expect(classified.statusCode, classified.body).toBe(201);
  expect(classified.json().attributes).toMatchObject({
    ...base,
    usage: "首页插画",
    theme: "月下果园",
    width: 8,
    height: 8,
    alpha: false,
  });
  const plain = await importImage("skin_image", base, bytes, "art-unclassified");
  expect(plain.statusCode, plain.body).toBe(201);
  expect(plain.json().attributes).not.toHaveProperty("usage");
  expect(plain.json().attributes).not.toHaveProperty("theme");
  const filtered = await call("POST", "/items:search", {
    product_id: "skin_image",
    conditions: [
      { attribute: "usage", op: "EQ", value: "首页插画" },
      { attribute: "theme", op: "EQ", value: "月下果园" },
    ],
  });
  expect(filtered.status, JSON.stringify(filtered.body)).toBe(200);
  expect((filtered.body.items as Json[]).map((i) => i.id)).toEqual([classified.json().id]);
  expect((await call("GET", `/items/${plain.json().id}`)).status).toBe(200);
  for (const attributes of [
    { ...base, usage: "" },
    { ...base, theme: "自".repeat(81) },
  ]) {
    const invalid = await importImage("skin_image", attributes, bytes, "art-invalid");
    expect(invalid.statusCode, invalid.body).toBe(422);
    expect(invalid.json().code).toBe("ITEM_ATTRIBUTE_INVALID");
  }
});

test("a style over one imported reference, with the fake image provider", async () => {
  const current = await call("GET", "/image-settings");
  const saved = await call(
    "PUT",
    "/image-settings",
    { provider: "FAKE", default_model: "fake-flat" },
    { "if-match": current.headers.etag as string },
  );
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  reference = await importReference(
    "玩具参考",
    encodePng({ width: 4, height: 4, data: new Uint8Array(48).fill(180), channels: 3 }),
  );
  const done = await run("pixel_bus.style_finalize", {
    name: "玩具",
    label: "v1",
    references: [reference],
    prompt_prefix: "flat toy style",
  });
  style = done.result.items[0].item_id;
});

test("skin image: one grid image becomes a 4-frame strip; width, height and alpha are measured", async () => {
  const done = await run("pixel_bus.skin_image_generate", {
    target_slot: "bead.run",
    prompt: "a running bead person",
    style,
    frames: 4,
    frame_width: 64,
    frame_height: 64,
  });
  const inputs = (
    await harness.sql.query<{ role: string; ref_id: string }>(
      "SELECT role, ref_id FROM jobs.job_inputs WHERE job_id = $1 ORDER BY role",
      [done.id],
    )
  ).rows;
  expect(inputs).toEqual([
    { role: "style", ref_id: style },
    { role: "style.references", ref_id: reference },
  ]);
  const item = (await call("GET", `/items/${done.result.items[0].item_id}`)).body;
  expect(item.attributes).toMatchObject({
    target_slot: "bead.run",
    frames: 4,
    frame_width: 64,
    width: 256,
    height: 64,
    alpha: true,
  });
  expect(item.sources.map((s: Json) => [s.role, s.item?.id])).toEqual([["style", style]]);
  const content = await call("GET", `/items/${item.id}/content`);
  const strip = decodePng(new Uint8Array(content.raw));
  expect([strip.width, strip.height]).toEqual([256, 64]);
});

test("game art without style persists text-only and reference-only sources and image inputs", async () => {
  for (const withReference of [false, true]) {
    const done = await run("pixel_bus.skin_image_generate", {
      target_slot: "home.illustration",
      prompt: "a simple sunny bus stop",
      frame_width: 32,
      frame_height: 32,
      alpha: false,
      ...(withReference ? { derived_from_reference: [reference] } : {}),
    });
    const inputs = (
      await harness.sql.query<{ role: string; ref_id: string }>(
        "SELECT role, ref_id FROM jobs.job_inputs WHERE job_id = $1 ORDER BY role",
        [done.id],
      )
    ).rows;
    expect(inputs).toEqual(withReference ? [{ role: "derived_from_reference", ref_id: reference }] : []);
    const item = (await call("GET", `/items/${done.result.items[0].item_id}`)).body;
    expect(item.attributes).toMatchObject({ width: 32, height: 32, alpha: false });
    expect(item.sources.map((source: Json) => [source.role, source.item?.id])).toEqual(
      withReference ? [["derived_from_reference", reference]] : [],
    );
    const imageJobs = (
      await harness.sql.query<{ params: Json }>("SELECT params FROM jobs.jobs WHERE parent_job_id = $1", [done.id])
    ).rows;
    expect(imageJobs).toHaveLength(1);
    const sent = imageJobs[0]?.params;
    if (withReference) expect(sent?.prompt).toContain("a simple sunny bus stop");
    else expect(sent?.prompt).toBe("a simple sunny bus stop");
    if (withReference) expect(sent?.references).toHaveLength(1);
    else expect(sent).not.toHaveProperty("references");
  }
});

test("home illustrations are one game art item per theme and can derive from a previous scene", async () => {
  const type = "pixel_bus.home_image_generate";
  const invalid = await call("POST", "/jobs?validate_only=true", { type, params: { theme: "  " } });
  expect(invalid.status).toBe(422);
  const snow = await run(type, { theme: "雪山" });
  expect(snow.result.items).toHaveLength(1);
  const snowId = snow.result.items[0].item_id;
  const lake = await run(type, { theme: "湖泊", artwork: "撑荷叶伞的水獭", style, derived_from_skin: [snowId] });
  expect(lake.result.items).toHaveLength(1);
  const lakeId = lake.result.items[0].item_id;
  expect(lakeId).not.toBe(snowId);
  for (const [job, theme] of [
    [snow, "雪山"],
    [lake, "湖泊"],
  ] as const) {
    const id = job.result.items[0].item_id;
    const item = (await call("GET", `/items/${id}`)).body;
    expect(item.attributes).toMatchObject({
      usage: "首页插画",
      theme,
      frames: 1,
      frame_width: 1024,
      width: 1024,
      height: 2048,
      alpha: false,
    });
    const filtered = await call("POST", "/items:search", {
      product_id: "skin_image",
      conditions: [
        { attribute: "usage", op: "EQ", value: "首页插画" },
        { attribute: "theme", op: "EQ", value: theme },
      ],
    });
    expect((filtered.body.items as Json[]).map((i) => i.id)).toEqual([id]);
    const children = (
      await harness.sql.query<{ type: string; params: Json }>(
        "SELECT type, params FROM jobs.jobs WHERE parent_job_id = $1",
        [job.id],
      )
    ).rows;
    expect(children).toHaveLength(1);
    expect(children[0]).toMatchObject({
      type: "images.generate",
      params: { prompt: expect.stringContaining(theme), background: "opaque", size: "1024x2048" },
    });
    const sent = children[0]?.params;
    if (job === snow) {
      expect(sent).not.toHaveProperty("references");
      expect(item.sources).toEqual([]);
    } else {
      expect(sent?.prompt).toContain("撑荷叶伞的水獭");
      expect(sent?.references).toHaveLength(2);
      expect(item.sources.map((s: Json) => [s.role, s.item?.id]).sort()).toEqual([
        ["derived_from_skin", snowId],
        ["style", style],
      ]);
    }
  }
  // 取景只复制原件和写入标准锚点，不再购买图片，也不回写原件。
  const focusType = "pixel_bus.home_image_focus";
  const focus = { derived_from_skin: [snowId], left: 134, top: 350, right: 890, bottom: 1374 };
  const rejected = await call("POST", "/jobs?validate_only=true", { type: focusType, params: { ...focus, left: 900 } });
  expect(rejected.status).toBe(422);
  const focused = await run(focusType, focus);
  expect(focused.child_count).toBe(0);
  const original = (await call("GET", `/items/${snowId}`)).body;
  const saved = (await call("GET", `/items/${focused.result.items[0].item_id}`)).body;
  expect(saved.content.sha256).toBe(original.content.sha256);
  expect(saved.id).not.toBe(original.id);
  expect(original.attributes.anchors).toBeUndefined();
  expect(saved.attributes).toMatchObject({
    theme: "雪山",
    anchor_names: ["focus_min", "focus_max"],
    anchors: ["focus_min@0.1309,0.1709", "focus_max@0.8691,0.6709"],
  });
  expect(saved.sources).toMatchObject([{ role: "derived_from_skin", item: { id: snowId } }]);
  const revised = await run(focusType, { ...focus, derived_from_skin: [saved.id], left: 0 });
  const next = (await call("GET", `/items/${revised.result.items[0].item_id}`)).body;
  expect(next.attributes.anchors[0]).toBe("focus_min@0,0.1709");
  expect(next.sources[0].item.id).toBe(saved.id);
});

test("ui image: three named states, each fitted by the slice, joined into one strip", async () => {
  const done = await run("pixel_bus.ui_image_generate", {
    target_slot: "ui.play",
    prompt: "a round play button",
    style,
    frames: 3,
    states: ["normal", "pressed", "disabled"],
    frame_width: 96,
    frame_height: 40,
    slice: { top: 10, right: 12, bottom: 10, left: 12 },
  });
  const item = (await call("GET", `/items/${done.result.items[0].item_id}`)).body;
  expect(item.attributes).toMatchObject({
    frames: 3,
    frame_width: 96,
    width: 288,
    height: 40,
    states: ["normal", "pressed", "disabled"],
    slice_left: 12,
  });
  const products = (await call("GET", "/products")).body.items as Json[];
  expect(products.find((p) => p.id === "ui_image")?.media.frames).toEqual({
    count: "frames",
    labels: "states",
    layers: null,
    anchors: null,
  });
});

test("saved parts sheet is sliced into a layered body and doors with their own sizes and anchors", async () => {
  const generated = await run("pixel_bus.asset_sheet_generate", {
    label: "bus parts",
    assembly: "bus",
    prompt: "a small bus",
    style,
    grid: { columns: 3, rows: 1 },
    cells: [
      { target_slot: "bus.body", prompt: "the body", anchors: ["hinge.l@0.2,0.5"] },
      { target_slot: "bus.door.l", prompt: "the left door", anchors: ["hinge@0,0.5"] },
      { target_slot: "bus.door.r", prompt: "the right door" },
    ],
    key: { regions: "the body paint" },
  });
  const original = generated.result.items[0].item_id;
  const done = await run("pixel_bus.asset_sheet_slice", {
    sliced_from: original,
    mode: "grid",
    frame: { width: 96, height: 48 },
    item_frames: [
      { target_slot: "bus.door.l", width: 24, height: 32 },
      { target_slot: "bus.door.r", width: 24, height: 32 },
    ],
  });
  const items = await Promise.all(
    (done.result.items as Json[]).map(async (i) => (await call("GET", `/items/${i.item_id}`)).body),
  );
  expect(
    items.map((i) => [i.attributes.target_slot, i.attributes.assembly, i.attributes.width, i.attributes.height]),
  ).toEqual([
    ["bus.body", "bus", 96, 144],
    ["bus.door.l", "bus", 24, 96],
    ["bus.door.r", "bus", 24, 96],
  ]);
  expect(items[0]?.attributes.layers).toEqual(["shade", "detail", "highlight"]);
  expect(items[1]?.attributes.anchors).toHaveLength(1);
  for (const item of items) expect(item.sources).toMatchObject([{ role: "sliced_from", item: { id: original } }]);
  expect((await call("GET", `/items/${original}`)).body.product_id).toBe("asset_sheet");
});

test("asset sheet: one 2 × 2 sheet, sliced into three skin images and one ui image sourced from it (M11 2a++)", async () => {
  // The fake provider draws one centred block over the transparent canvas: it spans all four cells, so slicing splits it
  // at the grid lines (one piece per cell).
  const generated = await run("pixel_bus.asset_sheet_generate", {
    label: "第 1 关的车",
    style,
    prompt: "toy cars seen from the front above",
    cells: [
      { target_slot: "car.red", prompt: "a small car", anchors: ["hinge@0,0.5"] },
      { target_slot: "car.blue", prompt: "a small van" },
      { target_slot: "car.green", prompt: "a small truck" },
      { target_product: "ui_image", target_slot: "ui.play", prompt: "a round play button" },
    ],
    grid: { columns: 2, rows: 2 },
    key: { regions: "the car paint" },
    assembly: "cars",
  });
  const sheet = generated.result.items[0].item_id as string;
  const sheetItem = (await call("GET", `/items/${sheet}`)).body;
  expect(sheetItem.attributes).toMatchObject({ columns: 2, rows: 2, key_color: "#FF00FF", width: 1536, height: 1536 });

  const skins = await run("pixel_bus.asset_sheet_slice", { sliced_from: sheet, frame: { width: 128, height: 128 } });
  const items = await Promise.all(
    (skins.result.items as Json[]).map(async (i) => (await call("GET", `/items/${i.item_id}`)).body),
  );
  expect(items.map((i) => [i.attributes.target_slot, i.attributes.assembly, i.attributes.width])).toEqual([
    ["car.red", "cars", 128],
    ["car.blue", "cars", 128],
    ["car.green", "cars", 128],
  ]);
  expect(items[0]?.attributes.anchors).toHaveLength(1);
  expect(((items[0]?.sources ?? []) as Json[]).map((s) => s.role)).toEqual(["sliced_from"]);
  expect(JSON.stringify(items[0]?.sources)).toContain(sheet);

  const ui = await run("pixel_bus.asset_sheet_slice_ui", {
    sliced_from: sheet,
    targets: [
      { target_slot: "ui.play", frame_width: 96, frame_height: 48, slice: { top: 8, right: 8, bottom: 8, left: 8 } },
    ],
  });
  const button = (await call("GET", `/items/${ui.result.items[0].item_id}`)).body;
  expect(button.attributes).toMatchObject({ target_slot: "ui.play", width: 96, height: 48 });
});

test("one sheet job persists its original and cuts both products from that id", async () => {
  const done = await run("pixel_bus.sheet_compose", {
    image: {
      label: "图与按钮",
      style,
      prompt: "toys",
      grid: { columns: 2, rows: 1 },
      cells: [
        { target_slot: "pet.hat", prompt: "hat" },
        { target_product: "ui_image", target_slot: "ui.hat", prompt: "hat button" },
      ],
    },
    skin: { frame: { width: 96, height: 96 }, mode: "grid" },
    ui: {
      mode: "grid",
      targets: [
        { target_slot: "ui.hat", frame_width: 64, frame_height: 64, slice: { top: 0, right: 0, bottom: 0, left: 0 } },
      ],
    },
  });
  expect(done.result.cuts.map((c: Json) => c.product)).toEqual(["skin_image", "ui_image"]);
  for (const cut of done.result.cuts) {
    expect(cut.item_ids).toHaveLength(1);
    const item = (await call("GET", `/items/${cut.item_ids[0]}`)).body;
    expect(item.product_id).toBe(cut.product);
    expect(item.sources).toMatchObject([{ role: "sliced_from", item: { id: done.result.sheet.item_id } }]);
  }
});
