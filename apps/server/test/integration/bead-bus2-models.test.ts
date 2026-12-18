// 用真实件、对象存储、回收站和导出任务验证三维原件管理。测试游戏也自行登记相同产品。
import { createHash } from "node:crypto";
import { beadBus2Game } from "@erp4/game-bead-bus2/module";
import { defineGame } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type AlbumsHarness, call, HOST, openAlbumsHarness, readZip, settled, WRITE } from "./albums-harness.ts";

const game = "bead-bus2";
// 常规测试验证禁用时仍能管理原件。显式指定本地镜像的验收运行还会经过真实的隔离执行器。
const blenderImage = process.env.ERP4_TEST_BLENDER_IMAGE;
const products = beadBus2Game.products.filter((p) => ["model_asset", "render_recipe"].includes(p.id));
let h: AlbumsHarness;
beforeAll(async () => {
  h = await openAlbumsHarness({
    worker: true,
    ...(blenderImage ? { blenderImage } : {}),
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
const skin = {
  product: "skin_image",
  attributes: { target_slot: "home.bus", frames: 1, frame_width: 2 },
  type: "image/png",
  ext: "png",
  bytes: Buffer.from(encodePng({ width: 2, height: 1, data: new Uint8Array([180, 10, 20, 255, 0, 0, 0, 0]) })),
};
type Original = typeof model | typeof recipe | typeof skin;

async function trashAction(action: "purge" | "restore", id: string) {
  const entries = [{ kind: "ITEM", id, deletion_generation: 1 }];
  const response = await call(h, "POST", `/trash-entries:batch-${action}`, { game, body: { entries } });
  return response.body.results[0];
}

async function upload(
  file: Original,
  key: string,
  target = game,
  sources: { role: string; item_id: string; position: null }[] = [],
) {
  const form = new FormData();
  form.set(
    "metadata",
    JSON.stringify({ product_id: file.product, attributes: file.attributes, sources, import_key: key }),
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

// 真机出图包含两次容器冷启动与两次 CPU 渲染。
test("model jobs use frozen inputs, or refuse execution if no renderer was deployed", async () => {
  const original = await upload(model, "job-model");
  const plan = await upload(recipe, "job-preview");
  expect(original.status).toBe(201);
  expect(plan.status).toBe(201);
  const submit = (type: string, params: Record<string, string>) =>
    call(h, "POST", "/jobs", { game, body: { type, params } });
  const input = { model: original.body.id, recipe: plan.body.id };
  for (const role of ["model", "recipe"] as const) {
    const forged = await upload(skin, `forged-${role}`, game, [{ role, item_id: input[role], position: null }]);
    expect(forged.body).toMatchObject({
      code: "ITEM_ATTRIBUTE_INVALID",
      errors: [expect.objectContaining({ pointer: "/metadata/sources/0/role", code: "NOT_ALLOWED" })],
    });
  }
  const existing = await upload(skin, "flat-skin");
  expect(existing.status, JSON.stringify(existing.body)).toBe(201);
  expect((await call(h, "DELETE", `/items/${existing.body.id}`, { game })).status).toBe(204);
  expect((await trashAction("restore", existing.body.id)).status).toBe(200);
  const preview = await submit("bead_bus2.model_preview", { ...input, name: "三角形预览" });
  if (!blenderImage) {
    expect(preview.status, JSON.stringify(preview.body)).toBe(422);
    expect(preview.body).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(preview.body.detail).toContain("Blender");
    return;
  }
  expect(preview.status, JSON.stringify(preview.body)).toBe(202);
  const wrong = await submit("bead_bus2.model_render", { ...input, target_slot: "home.bus" });
  expect(wrong.status).toBe(422);
  const formal = await upload(
    {
      ...recipe,
      bytes: Buffer.from(
        JSON.stringify({
          ...JSON.parse(recipe.bytes.toString()),
          purpose: "render",
          projection: "perspective",
          yaw_deg: 25,
          width: 256,
        }),
      ),
    },
    "job-formal",
  );
  const oversized = await upload(
    {
      ...recipe,
      bytes: Buffer.from(JSON.stringify({ ...JSON.parse(recipe.bytes.toString()), purpose: "render", width: 2049 })),
    },
    "job-too-wide",
  );
  expect(oversized.status).toBe(201);
  const rejected = await submit("bead_bus2.model_render", {
    ...input,
    recipe: oversized.body.id,
    target_slot: "home.bus",
  });
  expect(rejected.status).toBe(422);
  expect(rejected.body.errors).toContainEqual(
    expect.objectContaining({ pointer: "/params/recipe", code: "OUT_OF_RANGE" }),
  );
  const render = await submit("bead_bus2.model_render", { ...input, recipe: formal.body.id, target_slot: "home.bus" });
  expect(render.status, JSON.stringify(render.body)).toBe(202);
  const outputs: { id: string; source: string }[] = [];
  for (const [jobId, product, source, width] of [
    [preview.body.id, "model_preview", plan.body.id, 512],
    [render.body.id, "skin_image", formal.body.id, 256],
  ] as const) {
    const job = await settled(h, jobId, game);
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    expect(job.basis.model_render).toMatchObject({
      image_id: blenderImage,
      model_sha256: original.body.content.sha256,
      recipe_sha256: (source === plan.body.id ? plan : formal).body.content.sha256,
    });
    const item = (await call(h, "GET", `/items/${job.result.items[0].item_id}`, { game })).body;
    expect(item).toMatchObject({
      product_id: product,
      attributes: { render_image_id: blenderImage, width, height: 256 },
      content: { media_type: "image/png" },
    });
    outputs.push({ id: item.id, source });
    expect(item.sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: "model", item: expect.objectContaining({ id: input.model }) }),
        expect.objectContaining({ role: "recipe", item: expect.objectContaining({ id: source }) }),
      ]),
    );
  }
  expect((await call(h, "DELETE", `/items/${input.model}`, { game })).status).toBe(409);
  for (const { id, source } of outputs) {
    expect((await call(h, "DELETE", `/items/${id}`, { game })).status).toBe(204);
    expect((await call(h, "DELETE", `/items/${source}`, { game })).status).toBe(204);
    expect(await trashAction("restore", id)).toMatchObject({ status: 409, problem: { code: "TRASH_SOURCE_MISSING" } });
    expect((await trashAction("purge", source)).status).toBe(204);
    expect(await trashAction("restore", id)).toMatchObject({ status: 409, problem: { code: "TRASH_SOURCE_PURGED" } });
  }
}, 90000);
