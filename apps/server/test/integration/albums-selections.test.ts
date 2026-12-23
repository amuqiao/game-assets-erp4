// 一格选成品，经真实册发布与导出展开叶子；换展示图复用动作图，第二游戏可直接选择单图。
import { defineAssetContract, defineGame, defineProduct, defineSlotSpec, z } from "@erp4/sdk";
import { readAssetPack } from "@erp4/sdk/asset-pack";
import { encodePng } from "@erp4/sdk/png";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type AlbumsHarness, call, HOST, openAlbumsHarness, readZip, settled } from "./albums-harness.ts";

const image = defineProduct({
  id: "picture",
  title: "图片",
  attributes: [
    { name: "name", title: "名称", type: "STRING", source: "GIVEN", required: true, key: true },
    { name: "width", title: "宽", type: "INTEGER", source: "GIVEN", required: true },
  ],
  title_attribute: "name",
  media: { content: ["image/png"] },
  slot_spec: defineSlotSpec({
    schema: z.strictObject({ width: z.int().positive() }),
    conditions: (s) => [{ attribute: "width", op: "EQ", value: s.width }],
  }),
  delivery: (item) => ({
    kind: "image",
    blocks: {
      image: {
        width: Number(item.attributes.width),
        height: 4,
        scale: 1,
        color_space: "srgb",
        alpha: "none",
        trimmed: false,
      },
      grid: {
        frame_width: Number(item.attributes.width),
        frame_height: 4,
        columns: 1,
        rows: 1,
        frames: 1,
        spacing: 0,
        margin: 0,
      },
    },
  }),
});
const combo = defineProduct({
  id: "appearance",
  title: "外观",
  attributes: [{ name: "name", title: "名称", type: "STRING", source: "GIVEN", required: true, key: true }],
  title_attribute: "name",
  media: { content: ["application/json"] },
  sources: ["portrait", "drive"].map((role) => ({
    role,
    title: role,
    product: "picture",
    required: true,
    required_on_restore: true,
  })),
  delivery_roles: ["drive", "portrait"].map((role) => ({ role, source: role })),
  slot_spec: defineSlotSpec({
    schema: z.strictObject({
      outputs: z.strictObject({
        drive: z.strictObject({ width: z.int() }),
        portrait: z.strictObject({ width: z.int() }),
      }),
    }),
    conditions: (s) =>
      Object.entries(s.outputs).map(([role, spec]) => ({ attribute: role + ".width", op: "EQ", value: spec.width })),
  }),
});
const grouped = defineAssetContract({
  game_id: "shelf",
  id: "art",
  version: 2,
  jpeg: { key: "vehicle.portrait", quality: 88 },
  slots: ["vehicle.drive", "vehicle.portrait"].map((name) => ({ name, product_id: "picture", spec: { width: 4 } })),
  selections: [
    {
      position: "vehicle",
      product_id: "appearance",
      outputs: { drive: "vehicle.drive", portrait: "vehicle.portrait" },
    },
  ],
});
const shared = defineAssetContract({
  game_id: "shelf",
  id: "shared",
  version: 2,
  slots: ["left.drive", "right.drive", "shared.portrait"].map((name) => ({
    name,
    product_id: "picture",
    spec: { width: 4 },
  })),
  selections: ["left", "right"].map((position) => ({
    position,
    product_id: "appearance",
    outputs: { drive: `${position}.drive`, portrait: "shared.portrait" },
  })),
});
const single = defineAssetContract({
  game_id: "single-image",
  id: "art",
  version: 2,
  slots: [{ name: "cover", product_id: "picture", spec: { width: 4 } }],
  selections: [{ position: "cover", product_id: "picture", outputs: { main: "cover" } }],
});
let h: AlbumsHarness;
beforeAll(async () => {
  h = await openAlbumsHarness({
    worker: true,
    games: [
      defineGame({
        id: "shelf",
        title: "组合",
        errorPrefix: "SHELF",
        products: [image, combo],
        jobs: [],
        asset_contracts: [grouped, shared],
      }),
      defineGame({
        id: "single-image",
        title: "单图",
        errorPrefix: "SINGLE_IMAGE",
        products: [image],
        jobs: [],
        asset_contracts: [single],
      }),
    ],
  });
});
afterAll(() => h.close());

async function imported(
  game: string,
  name: string,
  product_id = "picture",
  sources: { role: string; item_id: string }[] = [],
  width = 4,
) {
  const boundary = "----selection";
  const metadata = {
    product_id,
    attributes: { name, ...(product_id === "picture" ? { width } : {}) },
    sources: sources.map((s) => ({ ...s, position: null })),
    import_key: name,
  };
  const media = product_id === "picture" ? "image/png" : "application/json";
  const bytes =
    product_id === "picture"
      ? encodePng({
          width,
          height: 4,
          data: Uint8Array.from({ length: width * 4 * 4 }, (_, i) => (i % 4 === 3 ? 255 : name.charCodeAt(0))),
        })
      : new TextEncoder().encode(JSON.stringify({ name, roles: sources.map((s) => s.role) }));
  const response = await h.app.inject({
    method: "POST",
    url: `/api/games/${game}/items:import`,
    headers: { ...HOST, "x-client": "CLI", "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify(metadata)}\r\n`,
      ),
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="content"; filename="source"\r\nContent-Type: ${media}\r\n\r\n`,
      ),
      Buffer.from(bytes),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json().id as string;
}
async function head(game: string, album: string) {
  return call(h, "GET", `/albums/${album}`, { game });
}
async function cells(game: string, album: string) {
  return (await call(h, "GET", `/albums/${album}/cells`, { game })).body.cells;
}
async function publish(game: string, album: string) {
  const result = await call(h, "POST", `/albums/${album}:publish`, {
    game,
    ifMatch: (await head(game, album)).etag as string,
  });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}
async function exported(game: string, album: string) {
  const submitted = await call(h, "POST", `/albums/${album}:export`, { game, body: {} });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(202);
  const job = await settled(h, submitted.body.id, game);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  const response = await h.app.inject({
    method: "GET",
    url: `/api/games/${game}/jobs/${job.id}/files/${job.result.files[0].name}`,
    headers: HOST,
  });
  expect(response.statusCode).toBe(200);
  const files = readZip(new Uint8Array(response.rawPayload));
  const pack = readAssetPack(files);
  expect(pack.rejected).toEqual([]);
  return JSON.parse(new TextDecoder().decode(files["asset-pack.json"]));
}

test("one chosen appearance expands fixed sources; portrait revision preserves drive and the original album", async () => {
  const drive = await imported("shelf", "drive");
  const portrait = await imported("shelf", "portrait");
  const revisedPortrait = await imported("shelf", "revised-portrait");
  const first = await imported("shelf", "C1", "appearance", [
    { role: "drive", item_id: drive },
    { role: "portrait", item_id: portrait },
  ]);
  const second = await imported("shelf", "C2", "appearance", [
    { role: "drive", item_id: drive },
    { role: "portrait", item_id: revisedPortrait },
  ]);
  const created = await call(h, "POST", "/albums", {
    game: "shelf",
    body: { name: "原册", exporter: "asset-pack", contract_digest: grouped.digest },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  expect(created.body.slots).toHaveLength(1);
  const a = created.body.id as string;
  const cell = (await cells("shelf", a))[0];
  const placed = await call(h, "POST", `/albums/${a}:set-cells`, {
    body: { changes: [{ cell_id: cell.id, expected_item_id: null, item_id: first }] },
  });
  expect(placed.status, JSON.stringify(placed.body)).toBe(200);
  await publish("shelf", a);
  const original = await exported("shelf", a);
  expect(original.entries.map((e: { key: string; media_type: string }) => [e.key, e.media_type])).toEqual([
    ["vehicle.drive", "image/png"],
    ["vehicle.portrait", "image/jpeg"],
  ]);
  expect(original.selections).toEqual([
    {
      position: "vehicle",
      product_id: "appearance",
      item_id: first,
      outputs: [
        { role: "drive", key: "vehicle.drive", item_id: drive },
        { role: "portrait", key: "vehicle.portrait", item_id: portrait },
      ],
    },
  ]);
  const copy = await call(h, "POST", `/albums/${a}:copy`, { body: { name: "修订册" } });
  expect(copy.status).toBe(201);
  const b = copy.body.id as string;
  const replacement = await call(h, "POST", `/albums/${b}:set-cells`, {
    body: { changes: [{ cell_id: (await cells("shelf", b))[0].id, expected_item_id: first, item_id: second }] },
  });
  expect(replacement.status, JSON.stringify(replacement.body)).toBe(200);
  await publish("shelf", b);
  const revised = await exported("shelf", b);
  expect(revised.entries.find((e: { key: string }) => e.key === "vehicle.drive").sha256).toBe(
    original.entries.find((e: { key: string }) => e.key === "vehicle.drive").sha256,
  );
  expect(revised.entries.find((e: { key: string }) => e.key === "vehicle.portrait").item_id).toBe(revisedPortrait);
  expect(await exported("shelf", a)).toEqual(original);
  const deletion = await call(h, "DELETE", `/items/${drive}`);
  expect(deletion.status).toBe(409);
  expect(deletion.body.code).toBe("ITEM_HAS_HOLDERS");
});

test("source attributes govern candidates and manual placement, while another game selects a direct image", async () => {
  const wrong = await imported("shelf", "wrong-width", "picture", [], 8);
  const right = await imported("shelf", "right-width");
  const invalid = await imported("shelf", "invalid-combo", "appearance", [
    { role: "drive", item_id: wrong },
    { role: "portrait", item_id: right },
  ]);
  const created = await call(h, "POST", "/albums", {
    body: { name: "不合规格", exporter: "asset-pack", contract_digest: grouped.digest },
  });
  const cell = (await cells("shelf", created.body.id))[0];
  const rejected = await call(h, "POST", `/albums/${created.body.id}:set-cells`, {
    body: { changes: [{ cell_id: cell.id, expected_item_id: null, item_id: invalid }] },
  });
  expect(rejected.status, JSON.stringify(rejected.body)).toBe(409);
  expect(rejected.body.code).toBe("ALBUM_CELL_CONFLICT");
  expect(rejected.body.conflicts).toEqual([
    expect.objectContaining({ cell_id: cell.id, reason_code: "CELL_SPEC_MISMATCH" }),
  ]);
  expect((await cells("shelf", created.body.id))[0].item).toBeNull();
  const imageId = await imported("single-image", "cover");
  const simple = await call(h, "POST", "/albums", {
    game: "single-image",
    body: { name: "单张图", exporter: "asset-pack", contract_digest: single.digest },
  });
  const simpleCell = (await cells("single-image", simple.body.id))[0];
  const placed = await call(h, "POST", `/albums/${simple.body.id}:set-cells`, {
    game: "single-image",
    body: { changes: [{ cell_id: simpleCell.id, expected_item_id: null, item_id: imageId }] },
  });
  expect(placed.status, JSON.stringify(placed.body)).toBe(200);
  await publish("single-image", simple.body.id);
  expect((await exported("single-image", simple.body.id)).selections).toEqual([
    {
      position: "cover",
      product_id: "picture",
      item_id: imageId,
      outputs: [{ role: "main", key: "cover", item_id: imageId }],
    },
  ]);
});

test("A12 validates the projected shared output before preview and write, including a coordinated change", async () => {
  const album = await call(h, "POST", "/albums", {
    game: "shelf",
    body: { name: "共享", exporter: "asset-pack", contract_digest: shared.digest },
  });
  const id = album.body.id;
  const [left, right] = await cells("shelf", id);
  const a = await imported("shelf", "shared-a");
  const b = await imported("shelf", "shared-b");
  const drives = new Map([
    ["left", await imported("shelf", "left-image")],
    ["right", await imported("shelf", "right-image")],
  ]);
  const make = async (side: string, portrait: string) =>
    imported("shelf", side + portrait, "appearance", [
      { role: "drive", item_id: drives.get(side) as string },
      { role: "portrait", item_id: portrait },
    ]);
  const first = await make("left", a);
  const second = await make("right", a);
  const newLeft = await make("left", b);
  const newRight = await make("right", b);
  const set = (changes: object[], preview = false) =>
    call(h, "POST", `/albums/${id}:set-cells?validate_only=${preview}`, { game: "shelf", body: { changes } });
  const put = [
    { cell_id: left.id, expected_item_id: null, item_id: first },
    { cell_id: right.id, expected_item_id: null, item_id: second },
  ];
  expect((await set(put)).status).toBe(200);
  const change = [
    { cell_id: left.id, expected_item_id: first, item_id: newLeft },
    { cell_id: right.id, expected_item_id: second, item_id: newRight },
  ];
  for (const preview of [true, false]) {
    const conflict = await set(change.slice(0, 1), preview);
    expect(conflict.status).toBe(422);
    expect(conflict.body.errors[0].message).toMatch(/left.*portrait.*right.*portrait/);
  }
  expect((await set(change, true)).status).toBe(200);
  expect((await set(change)).status).toBe(200);
  await publish("shelf", id);
  expect((await exported("shelf", id)).entries).toHaveLength(3);
});
