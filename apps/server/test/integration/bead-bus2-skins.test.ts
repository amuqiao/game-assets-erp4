// bead-bus2 皮肤图与界面图在装配好的宿主上（PostgreSQL + MinIO，worker 在本进程，假供应商 `fake-flat`，ADR-0042 §4、
// §6）：导入一张参考图 → 画风定版 → 皮肤图生成（4 帧网格转横条）与界面图生成（3 个状态、九宫格规整）。根 Job 绑定画风的
// 参考（`style.references`），子 Job 带着参考摘要买一张网格图；件的宽、高、透明由服务端量出，帧数、帧宽、状态名是 GIVEN。
import { beadBus2Game } from "@erp4/game-bead-bus2/module";
import { decodePng, encodePng } from "@erp4/sdk/png";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

const GAME = "bead-bus2";
let harness: HostHarness;

beforeAll(async () => {
  harness = await openHostHarness({ games: [beadBus2Game] });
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

async function importReference(name: string, bytes: Uint8Array): Promise<string> {
  const boundary = "----skins";
  const metadata = { product_id: "reference_image", attributes: { name }, sources: [], import_key: name };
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
  const response = await harness.app.inject({
    method: "POST",
    url: `/api/games/${GAME}/items:import`,
    headers: { ...HOST, "x-client": "CLI", "content-type": `multipart/form-data; boundary=${boundary}` },
    payload,
  });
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
  const done = await run("bead_bus2.style_finalize", {
    name: "玩具",
    label: "v1",
    references: [reference],
    prompt_prefix: "flat toy style",
  });
  style = done.result.items[0].item_id;
});

test("skin image: one grid image becomes a 4-frame strip; width, height and alpha are measured", async () => {
  const done = await run("bead_bus2.skin_image_generate", {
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

test("ui image: three named states, each fitted by the slice, joined into one strip", async () => {
  const done = await run("bead_bus2.ui_image_generate", {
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

test("skin parts: one sheet makes a body and two doors, each layered with anchors on the frame (M11 2a+)", async () => {
  const done = await run("bead_bus2.skin_parts_generate", {
    assembly: "bus",
    prompt: "a small bus",
    style,
    parts: [
      { target_slot: "bus.body", prompt: "the body", frame_width: 96, frame_height: 48, anchors: ["hinge.l@0.2,0.5"] },
      {
        target_slot: "bus.door.l",
        prompt: "the left door",
        frame_width: 24,
        frame_height: 32,
        anchors: ["hinge@0,0.5"],
      },
      { target_slot: "bus.door.r", prompt: "the right door", frame_width: 24, frame_height: 32 },
    ],
    key: { regions: "the body paint" },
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
  const products = (await call("GET", "/products")).body.items as Json[];
  expect(products.find((p) => p.id === "skin_image")?.media.frames).toEqual({
    count: "frames",
    labels: "states",
    layers: "layers",
    anchors: "anchors",
  });
});

test("asset sheet: one 2 × 2 sheet, sliced into three skin images and one ui image sourced from it (M11 2a++)", async () => {
  // The fake provider draws one centred block over the transparent canvas: it spans all four cells, so slicing splits it
  // at the grid lines (one piece per cell).
  const generated = await run("bead_bus2.asset_sheet_generate", {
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
  expect(sheetItem.attributes).toMatchObject({ columns: 2, rows: 2, key_color: "#FF00FF", width: 1024, height: 1024 });

  const skins = await run("bead_bus2.asset_sheet_slice", { sliced_from: sheet, frame: { width: 128, height: 128 } });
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

  const ui = await run("bead_bus2.asset_sheet_slice_ui", {
    sliced_from: sheet,
    targets: [
      { target_slot: "ui.play", frame_width: 96, frame_height: 48, slice: { top: 8, right: 8, bottom: 8, left: 8 } },
    ],
  });
  const button = (await call("GET", `/items/${ui.result.items[0].item_id}`)).body;
  expect(button.attributes).toMatchObject({ target_slot: "ui.play", width: 96, height: 48 });
});
