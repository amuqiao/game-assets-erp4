// 用真实件、对象存储、回收站和导出任务验证三维原件管理。测试游戏也自行登记相同产品。
import { createHash } from "node:crypto";
import { beadBus2Game } from "@erp4/game-bead-bus2/module";
import { defineGame } from "@erp4/sdk";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type AlbumsHarness, call, HOST, openAlbumsHarness, readZip, settled, WRITE } from "./albums-harness.ts";

const game = "bead-bus2";
const products = beadBus2Game.products.filter((p) => ["model_asset", "render_recipe"].includes(p.id));
let h: AlbumsHarness;
beforeAll(async () => {
  h = await openAlbumsHarness({
    worker: true,
    games: [
      beadBus2Game,
      defineGame({
        id: "studio",
        title: "试验室",
        errorPrefix: "STUDIO",
        products,
        jobs: [],
      }),
    ],
  });
});
afterAll(async () => h?.close());

// 自包含三角形。改一个顶点即可得到同名的另一版原稿。
function triangle(x: number) {
  const json = JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [x, 1, 0] }],
    bufferViews: [{ buffer: 0, byteLength: 36, target: 34962 }],
    buffers: [{ byteLength: 36 }],
  });
  const header = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
  const out = Buffer.alloc(28 + header.length + 36);
  out.write("glTF");
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(header.length, 12);
  out.write("JSON", 16);
  header.copy(out, 20);
  out.writeUInt32LE(36, 20 + header.length);
  out.write("BIN", 24 + header.length);
  out.writeFloatLE(x, 28 + header.length + 12);
  out.writeFloatLE(1, 28 + header.length + 28);
  return out;
}
const model = {
  product: "model_asset",
  attributes: { name: "三角形", origin: "测试生成", license: "自制" },
  type: "model/gltf-binary",
  ext: "glb",
  bytes: triangle(1),
};
const recipe = {
  product: "render_recipe",
  attributes: { name: "侧面小样" },
  type: "application/json",
  ext: "json",
  bytes: Buffer.from(
    JSON.stringify({
      version: 1,
      purpose: "preview",
      projection: "orthographic",
      yaw_deg: -45,
      pitch_deg: 20,
      light: "studio",
      width: 512,
      height: 256,
      transparent: true,
    }),
  ),
};
type Original = typeof model | typeof recipe;

async function upload(file: Original, key: string, target = game) {
  const form = new FormData();
  form.set(
    "metadata",
    JSON.stringify({ product_id: file.product, attributes: file.attributes, sources: [], import_key: key }),
  );
  form.set("content", new Blob([new Uint8Array(file.bytes)], { type: file.type }), `file.${file.ext}`);
  const body = new Response(form);
  const response = await h.app.inject({
    method: "POST",
    url: `/api/games/${target}/items:import`,
    headers: { ...WRITE, "content-type": body.headers.get("content-type") as string },
    payload: Buffer.from(await body.arrayBuffer()),
  });
  return { status: response.statusCode, body: response.json() };
}

test("refuses disguised content and caller-provided measurements before registration", async () => {
  for (const file of [model, recipe]) {
    const rejected = await upload({ ...file, bytes: Buffer.from("{}") }, `bad-${file.ext}`);
    expect(rejected.body).toMatchObject({ code: "ITEM_CONTENT_INVALID" });
  }
  const fake = { ...model.attributes, mesh_count: 999 };
  expect((await upload({ ...model, attributes: fake }, "fake")).body).toMatchObject({ code: "ITEM_ATTRIBUTE_INVALID" });
});

test("independent, game-scoped originals survive trash, restore and raw ZIP export", async () => {
  expect(products).toHaveLength(2);
  for (const product of products) {
    expect(product.importable).toBe(true);
    expect(product.delivery).toBeUndefined();
  }
  const originals = new Map<string, Original>();
  for (const file of [model, recipe]) {
    const key = `first-${file.ext}`;
    const created = await upload(file, key);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id: string = created.body.id;
    originals.set(id, file);
    expect(await upload(file, key)).toMatchObject({ status: 200, body: { id } });
    const detail = await call(h, "GET", `/items/${id}`, { game });
    expect(detail.body).toMatchObject({
      product_id: file.product,
      title: file.attributes.name,
      attributes:
        file === model ? { ...model.attributes, mesh_count: 1, material_count: 0 } : { width: 512, height: 256 },
      content: { sha256: createHash("sha256").update(file.bytes).digest("hex"), media_type: file.type },
    });
    const other = await upload(file, key, "studio");
    expect(other.status).toBe(201);
    expect(other.body.id).not.toBe(id);
    expect((await call(h, "GET", `/items/${id}`, { game: "studio" })).status).toBe(404);
    expect((await call(h, "DELETE", `/items/${id}`, { game })).status).toBe(204);
    expect((await call(h, "POST", "/items:search", { game, body: { product_id: file.product } })).body.total).toBe(0);
    const trash = await call(h, "GET", "/trash-entries", { game });
    const entry = trash.body.items[0];
    expect(entry).toMatchObject({ id, kind: "ITEM", actions: { restore: { allowed: true } } });
    const restored = await call(h, "POST", "/trash-entries:batch-restore", {
      game,
      body: { entries: [{ id, kind: "ITEM", deletion_generation: entry.deletion_generation }] },
    });
    expect(restored.body.results[0].status).toBe(200);
    const download = await h.app.inject({
      method: "GET",
      url: `/api/games/${game}/items/${id}/content`,
      headers: HOST,
    });
    expect(download.statusCode).toBe(200);
    expect(download.headers["content-disposition"]).toContain(`.${file.ext}`);
    expect(download.rawPayload).toEqual(file.bytes);
  }
  const next = { ...model, bytes: triangle(2) };
  expect((await upload(next, "first-glb")).status).toBe(409);
  expect((await upload(next, "second-glb")).status).toBe(201);
  expect((await call(h, "POST", "/items:search", { game, body: { product_id: model.product } })).body.total).toBe(2);
  const response = await h.app.inject({
    method: "POST",
    url: `/api/games/${game}/items:export`,
    headers: { ...WRITE, "idempotency-key": "models-zip" },
    payload: { item_ids: [...originals.keys()] },
  });
  expect(response.statusCode, response.body).toBe(202);
  const job = await settled(h, response.json().id, game);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  const zip = await h.app.inject({
    method: "GET",
    url: `/api/games/${game}/jobs/${job.id}/files/items.zip`,
    headers: HOST,
  });
  expect(zip.statusCode).toBe(200);
  const entries = readZip(zip.rawPayload);
  for (const [id, file] of originals)
    expect(Buffer.from(entries[`${id}.${file.ext}`] as Uint8Array)).toEqual(file.bytes);
});
