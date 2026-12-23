// 用真实件、对象存储、回收站和导出任务验证三维原件管理。测试游戏也自行登记相同产品。
import { createHash } from "node:crypto";
import { beadBus2Game } from "@erp4/game-bead-bus2/module";
import { defineGame } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type AlbumsHarness, call, HOST, openAlbumsHarness, readZip, settled, WRITE } from "./albums-harness.ts";

const game = "bead-bus2";
// 常规测试验证禁用时仍能管理原件。显式指定本地镜像的验收运行还会经过真实的隔离执行器。
const blenderImage = process.env.ERP4_TEST_MODEL_IMAGE ?? process.env.ERP4_TEST_BLENDER_IMAGE;
const products = beadBus2Game.products.filter((p) => ["model_asset", "render_recipe"].includes(p.id));
let h: AlbumsHarness;
beforeAll(async () => {
  h = await openAlbumsHarness({
    worker: true,
    ...(blenderImage ? { blenderImage } : {}),
    games: [
      // 独立建模样例的单件清单不属于正式素材合同。
      { ...beadBus2Game, asset_contracts: [] },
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
  version: 1,
  purpose: "PREVIEW",
  projection: "ORTHOGRAPHIC",
  yaw_deg: -45,
  pitch_deg: 20,
  light: "STUDIO",
  pixel_width: 512,
  pixel_height: 256,
  transparent: true,
} as const;
const skin = {
  product: "skin_image",
  attributes: { target_slot: "home.bus", frames: 1, frame_width: 2 },
  type: "image/png",
  ext: "png",
  bytes: Buffer.from(encodePng({ width: 2, height: 1, data: new Uint8Array([180, 10, 20, 255, 0, 0, 0, 0]) })),
};
type Original = typeof model | typeof skin;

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
  for (const file of [model]) {
    const rejected = await upload({ ...file, bytes: Buffer.from("{}") }, `bad-${file.ext}`);
    expect(rejected.body).toMatchObject({ code: "ITEM_CONTENT_INVALID" });
  }
  const fake = { ...model.attributes, mesh_count: 999 };
  expect((await upload({ ...model, attributes: fake }, "fake")).body).toMatchObject({ code: "ITEM_ATTRIBUTE_INVALID" });
});

test("independent, game-scoped originals survive trash, restore and raw ZIP export", async () => {
  expect(products.map((p) => p.id)).toEqual(["model_asset"]);
  expect(beadBus2Game.products.some((p) => p.id === "model_preview")).toBe(false);
  for (const product of products) {
    expect(product.importable).toBe(true);
    expect(product.delivery).toBeUndefined();
  }
  const originals = new Map<string, Original>();
  for (const file of [model]) {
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
      attributes: { ...model.attributes, mesh_count: 1, material_count: 0 },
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

test("shared presets are scoped, versioned and cannot overwrite a concurrent edit", async () => {
  const path = "/render-presets";
  const list = await call(h, "GET", path, { game });
  expect(list.body).toEqual({ presets: [] });
  const body = { presets: [{ name: "斜侧面", recipe }] };
  expect((await call(h, "PUT", path, { game, body })).status).toBe(428);
  const put = () => call(h, "PUT", path, { game, body, ifMatch: list.etag as string });
  const writes = await Promise.all([put(), put()]);
  expect(writes.map((r) => r.status).sort()).toEqual([200, 412]);
  expect((await call(h, "GET", path, { game: "studio" })).body).toEqual({ presets: [] });
  const saved = await call(h, "GET", path, { game });
  expect(saved.body).toEqual(body);
  expect(saved.etag).not.toBe(list.etag);
  const invalid = await call(h, "PUT", path, {
    game,
    body: { presets: [...body.presets, ...body.presets] },
    ifMatch: saved.etag as string,
  });
  expect(invalid.status).toBe(400);
});

test("model jobs keep exact records, refuse forged sources and protect shared images", async () => {
  const original = await upload(model, "job-model");
  expect(original.status).toBe(201);
  const id: string = original.body.id;
  const other = (await upload({ ...model, bytes: triangle(4) }, "job-other")).body.id;
  const forged = await upload(skin, "forged-model", game, [{ role: "model", item_id: id, position: null }]);
  expect(forged.body).toMatchObject({
    code: "ITEM_ATTRIBUTE_INVALID",
    errors: [expect.objectContaining({ pointer: "/metadata/sources/0/role", code: "NOT_ALLOWED" })],
  });
  const existing = await upload(skin, "flat-skin");
  expect(existing.status).toBe(201);
  expect((await call(h, "DELETE", `/items/${existing.body.id}`, { game })).status).toBe(204);
  expect((await trashAction("restore", existing.body.id)).status).toBe(200);
  const submit = (type: string, params: Record<string, unknown>) =>
    call(h, "POST", "/jobs", { game, body: { type, params } });
  const jobType = "production.render_model";
  const input = { model: id, name: "三角形", recipe };
  const records = `/items/${id}/renders`;
  expect((await call(h, "GET", records, { game })).body).toMatchObject({ items: [], cover_id: null });
  expect((await call(h, "GET", records, { game: "studio" })).status).toBe(404);
  const preview = await submit(jobType, input);
  if (!blenderImage) {
    expect(preview.status, JSON.stringify(preview.body)).toBe(422);
    expect(preview.body.detail).toContain("Blender");
    return;
  }
  expect(preview.status, JSON.stringify(preview.body)).toBe(202);
  const formal = { ...recipe, purpose: "RENDER", projection: "PERSPECTIVE", pixel_width: 256 };
  const rejected = await submit(jobType, { ...input, recipe: { ...formal, pixel_width: 2049 } });
  expect(rejected.status).toBe(422);
  expect(rejected.body.errors).toContainEqual(
    expect.objectContaining({ pointer: "/params/recipe", code: "OUT_OF_RANGE" }),
  );
  const render = await submit(jobType, { ...input, recipe: formal });
  expect(render.status).toBe(202);
  for (const [jobId, params] of [
    [preview.body.id, recipe],
    [render.body.id, formal],
  ] as const) {
    const job = await settled(h, jobId, game);
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    expect(job.basis.model_render).toMatchObject({
      image_id: blenderImage,
      model_sha256: original.body.content.sha256,
      recipe: params,
    });
    expect(job.result.render_id).toBe(jobId);
  }
  const old = await call(h, "GET", "/render-presets", { game });
  expect(
    (await call(h, "PUT", "/render-presets", { game, ifMatch: old.etag as string, body: { presets: [] } })).status,
  ).toBe(200);
  const list = await call(h, "GET", records, { game });
  expect(list.body.total).toBe(2);
  const renderId = render.body.id;
  const previewId = preview.body.id;
  expect(list.body.items).toContainEqual(expect.objectContaining({ id: renderId, recipe: formal, model_id: id }));
  expect((await call(h, "GET", `/items/${id}`, { game })).body.thumbnail).toEqual({ item_id: id, render_id: renderId });
  const cover = { render_id: renderId };
  expect((await call(h, "PUT", `/items/${other}/render-cover`, { game, body: cover })).status).toBe(404);
  expect((await call(h, "PUT", `/items/${id}/render-cover`, { game, body: cover })).status).toBe(204);
  const thumb = { item_id: id, ...cover };
  expect((await call(h, "GET", `/items/${id}`, { game })).body.thumbnail).toEqual(thumb);
  const download = () =>
    h.app.inject({ method: "GET", url: `/api/games/${game}${records}/${renderId}/content`, headers: HOST });
  const png = await download();
  expect(png.statusCode).toBe(200);
  const promote = (r: string) => submit("bead_bus2.model_skin", { model: id, render_id: r, target_slot: "home.bus" });
  expect((await promote(previewId)).status).toBe(422);
  const ui = (r: string) => submit("bead_bus2.model_ui", { model: id, render_id: r, target_slot: "home.badge" });
  expect((await ui(previewId)).status).toBe(422);
  const uiTask = await ui(renderId);
  expect(uiTask.status).toBe(202);
  const made = await settled(h, uiTask.body.id, game);
  expect(made.state, JSON.stringify(made.failure)).toBe("SUCCEEDED");
  const uiId = made.result.items[0].item_id;
  expect((await call(h, "GET", `/items/${uiId}`, { game })).body).toMatchObject({
    product_id: "ui_image",
    attributes: {
      render_id: renderId,
      render_image_id: blenderImage,
      slice_top: 0,
      slice_bottom: 0,
      slice_left: 0,
      slice_right: 0,
    },
    sources: [{ role: "model", item: { id } }],
  });
  expect((await call(h, "DELETE", `/items/${uiId}`, { game })).status).toBe(204);
  expect((await trashAction("purge", uiId)).status).toBe(204);
  const registered = await promote(renderId);
  expect(registered.status, JSON.stringify(registered.body)).toBe(202);
  const job = await settled(h, registered.body.id, game);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  const skinId = job.result.items[0].item_id;
  const item = (await call(h, "GET", `/items/${skinId}`, { game })).body;
  expect(item).toMatchObject({
    product_id: "skin_image",
    attributes: { render_id: renderId, render_image_id: blenderImage, width: 256, height: 256 },
    content: { sha256: createHash("sha256").update(png.rawPayload).digest("hex") },
  });
  expect(item.sources).toContainEqual(
    expect.objectContaining({ role: "model", item: expect.objectContaining({ id }) }),
  );
  const pack = (modelId: string) =>
    call(h, "POST", "/items:export", {
      game,
      body: { item_ids: [modelId], model_export: { kind: "HANDOFF", render_ids: [renderId], include_recipes: true } },
    });
  expect((await pack(other)).status).toBe(422);
  const packed = await pack(id);
  expect(packed.status, JSON.stringify(packed.body)).toBe(202);
  const exportJob = await settled(h, packed.body.id, game);
  expect(exportJob.state, JSON.stringify(exportJob.failure)).toBe("SUCCEEDED");
  const zip = await h.app.inject({
    method: "GET",
    url: `/api/games/${game}/jobs/${exportJob.id}/files/model-handoff.zip`,
    headers: HOST,
  });
  const files = readZip(zip.rawPayload);
  expect(Buffer.from(files[`${id}/renders/${renderId}.png`] as Uint8Array)).toEqual(png.rawPayload);
  expect(JSON.parse(new TextDecoder().decode(files[`${id}/recipes/${renderId}.json`]))).toEqual(formal);
  expect(files["asset-pack.json"]).toBeUndefined();
  expect((await call(h, "DELETE", `/items/${id}`, { game })).status).toBe(409);
  expect((await call(h, "DELETE", `/items/${skinId}`, { game })).status).toBe(204);
  expect((await trashAction("purge", skinId)).status).toBe(204);
  const blob = async () =>
    (await h.sql.query("SELECT unreferenced_since FROM items.blobs WHERE sha256=$1", [item.content.sha256])).rows[0];
  expect(await blob()).toEqual({ unreferenced_since: null });
  expect((await download()).rawPayload).toEqual(png.rawPayload);
  expect((await call(h, "DELETE", `/items/${id}`, { game })).status).toBe(204);
  expect((await trashAction("restore", id)).status).toBe(200);
  expect((await call(h, "GET", records, { game })).body.cover_id).toBe(renderId);
  expect((await call(h, "DELETE", `/items/${id}`, { game })).status).toBe(204);
  expect(
    (
      await call(h, "POST", "/trash-entries:batch-purge", {
        game,
        body: { entries: [{ id, kind: "ITEM", deletion_generation: 2 }] },
      })
    ).body.results[0].status,
  ).toBe(204);
  expect((await blob()).unreferenced_since).toBeInstanceOf(Date);
}, 90000);

test("a sealed builder registers a measured GLB with frozen inputs, or refuses missing execution", async () => {
  const params = { name: "小巴验收", paint: "TEAL", luggage: false };
  const submit = (input: Record<string, unknown>) =>
    call(h, "POST", "/jobs", { game, body: { type: "bead_bus2.orchard_coach_v1", params: input } });
  expect((await submit({ ...params, script: "unexpected.py" })).status).toBe(422);
  const job = await submit(params);
  if (!blenderImage) {
    expect(job.status, JSON.stringify(job.body)).toBe(422);
    expect(job.body.detail).toContain("Blender");
    return;
  }
  expect(job.status, JSON.stringify(job.body)).toBe(202);
  const built = await settled(h, job.body.id, game);
  if (!process.env.ERP4_TEST_MODEL_IMAGE) {
    // 仅部署旧版单帧镜像时，建模必须失败，不能把普通渲染结果登记为模型。
    expect(built.state).toBe("FAILED");
    expect(built.failure.code).toBe("PRODUCTION_RENDER_FAILED");
    return;
  }
  expect(built.state, JSON.stringify(built.failure)).toBe("SUCCEEDED");
  expect(built.basis.model_build).toEqual({
    image_id: blenderImage,
    game_id: game,
    builder_id: "orchard_coach",
    version: 1,
    source_sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    params: { paint: "TEAL", luggage: false },
  });
  expect(built.result.items).toHaveLength(1);
  const modelId = built.result.items[0].item_id;
  const item = await call(h, "GET", `/items/${modelId}`, { game });
  expect(item.body).toMatchObject({
    product_id: "model_asset",
    attributes: { name: params.name, origin: expect.stringContaining(built.basis.model_build.source_sha256) },
  });
  expect(item.body.attributes.mesh_count).toBeGreaterThan(0);
  expect(item.body.thumbnail).toEqual({ item_id: modelId, render_id: built.id });
  const file = await h.app.inject({ method: "GET", headers: HOST, url: `/api/games/${game}/items/${modelId}/content` });
  expect(file.rawPayload.subarray(0, 4).toString()).toBe("glTF");
  // 首页会还原程序材质，必须单独看原件，避免把全车发光或车窗纯白的问题藏起来。
  const json = file.rawPayload.subarray(20, 20 + file.rawPayload.readUInt32LE(12)).toString();
  const materials: { name: string; emissiveFactor?: number[]; pbrMetallicRoughness: { baseColorFactor?: number[] } }[] =
    JSON.parse(json).materials;
  expect(materials.filter((m) => m.emissiveFactor?.some((v) => v > 0)).map((m) => m.name)).toEqual(["Coach_Headlight"]);
  const glass = materials.find((m) => m.name === "Coach_Deep_teal_glass");
  expect(glass?.pbrMetallicRoughness.baseColorFactor?.slice(0, 3).every((v) => v < 1)).toBe(true);
  expect(createHash("sha256").update(file.rawPayload).digest("hex")).toBe(item.body.content.sha256);
}, 60000);

test("offline bakes bind exact files, survive concurrent retries and cannot impersonate production", async () => {
  const id = (await upload(model, "baked-model")).body.id;
  const image = (await upload(skin, "baked-output")).body.id;
  const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
  const receipt = {
    game_id: game,
    builder_id: "fixture",
    version: 2,
    source_sha256: "a".repeat(64),
    image_id: `sha256:${"b".repeat(64)}`,
    model_sha256: hash(model.bytes),
    files: { "drive.png": hash(skin.bytes) },
  };
  const metadata = {
    name: "关卡图集",
    operation: "DRIVE",
    receipt,
    original_item_id: image,
    delivery: { theme: "autumn" },
  };
  const path = `/items/${id}/renders`;
  async function post(data: unknown, bytes = skin.bytes, target = game) {
    const form = new FormData();
    form.set("metadata", JSON.stringify(data));
    form.set("content", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "drive.png");
    const body = new Response(form);
    const response = await h.app.inject({
      method: "POST",
      url: `/api/games/${target}${path}`,
      headers: { ...WRITE, "content-type": body.headers.get("content-type") as string },
      payload: Buffer.from(await body.arrayBuffer()),
    });
    return { status: response.statusCode, body: response.json() };
  }
  const foreign = (await upload(model, "foreign-bake", "studio")).body.id;
  for (const original_item_id of [id, foreign])
    expect((await post({ ...metadata, original_item_id })).status).toBe(422);
  expect((await post({ ...metadata, operation: "BUILD" })).status).toBe(400);
  expect((await post({ ...metadata, receipt: { ...receipt, script: "unsafe.py" } })).status).toBe(400);
  const [a, b] = await Promise.all([post(metadata), post(metadata)]);
  expect(a.status, JSON.stringify(a.body)).toBe(200);
  expect(b).toEqual(a);
  const r = a.body;
  const thumb = async () => (await call(h, "GET", `/items/${id}`, { game })).body.thumbnail;
  expect(await thumb()).toEqual({ item_id: id, render_id: r.id });
  expect(r.recipe).toEqual({
    purpose: "BAKE",
    builder_id: "fixture",
    version: 2,
    source_sha256: receipt.source_sha256,
    operation: "DRIVE",
    pixel_width: 2,
    pixel_height: 1,
    original_item_id: image,
    delivery: metadata.delivery,
  });
  expect((await call(h, "GET", path, { game })).body).toMatchObject({ items: [r], total: 1 });
  expect((await call(h, "GET", `/items/${image}`, { game })).body.sources).toEqual([]);
  expect((await post({ ...metadata, receipt: { ...receipt, game_id: "studio" } }, skin.bytes, "studio")).status).toBe(
    404,
  );
  for (const data of [
    { ...metadata, receipt: { ...receipt, model_sha256: "1".repeat(64) } },
    { ...metadata, receipt: { ...receipt, game_id: "studio" } },
    { ...metadata, operation: "PORTRAIT" },
    { ...metadata, name: "冲突" },
    { ...metadata, delivery: { theme: "wrong" } },
  ])
    expect((await post(data)).status).toBe(422);
  const broken = skin.bytes.subarray(0, 40);
  expect(
    (await post({ ...metadata, receipt: { ...receipt, files: { "drive.png": hash(broken) } } }, broken)).status,
  ).toBe(422);
  expect((await post(metadata, broken)).status).toBe(422);
  const submit = (type: string, params: Record<string, unknown>) =>
    call(h, "POST", "/jobs", { game, body: { type, params } });
  expect((await submit("bead_bus2.model_skin", { model: id, render_id: r.id, target_slot: "home.bus" })).status).toBe(
    422,
  );
  expect((await submit("production.render_model", { model: id, name: "拒绝烘焙", recipe: r.recipe })).status).toBe(422);
  const extra = await post({
    name: "检查帧",
    operation: "RUN",
    receipt: { ...receipt, files: { "run.png": hash(skin.bytes) } },
  });
  expect(extra.status).toBe(200);
  expect(extra.body.recipe.original_item_id).toBeUndefined();
  expect(await thumb()).toEqual({ item_id: id, render_id: r.id });
  for (const render_id of [extra.body.id, null]) {
    expect((await call(h, "PUT", `/items/${id}/render-cover`, { game, body: { render_id } })).status).toBe(204);
    expect(await thumb()).toEqual({ item_id: id, render_id: render_id ?? r.id });
    expect((await call(h, "GET", path, { game })).body.cover_id).toBe(render_id);
  }
  const packed = await call(h, "POST", "/items:export", {
    game,
    body: { item_ids: [id], model_export: { kind: "HANDOFF", render_ids: [r.id], include_recipes: true } },
  });
  expect(packed.status).toBe(202);
  const job = await settled(h, packed.body.id, game);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  const zip = await h.app.inject({
    method: "GET",
    url: `/api/games/${game}/jobs/${job.id}/files/model-handoff.zip`,
    headers: HOST,
  });
  const files = readZip(zip.rawPayload);
  expect(Buffer.from(files[`${id}/renders/${r.id}.png`] as Uint8Array)).toEqual(skin.bytes);
  expect(JSON.parse(new TextDecoder().decode(files[`${id}/recipes/${r.id}.json`]))).toEqual(r.recipe);
  expect(files[`${id}/renders/${extra.body.id}.png`]).toBeUndefined();
  const created = await call(h, "POST", "/albums:apply-manifest", {
    game,
    body: {
      exporter: "asset-pack",
      manifest: {
        format: "erp4.slot-manifest/1",
        game_id: game,
        pack: "demo.baked",
        slots: [
          {
            name: "home.bus",
            product_id: "skin_image",
            spec: { frame_width: 2, frame_height: 1, alpha: true, frames: 1 },
          },
        ],
      },
    },
  });
  expect(created.body.album, JSON.stringify(created.body)).toBeDefined();
  const album = created.body.album.id;
  const pathAlbum = `/albums/${album}`;
  const cells = await call(h, "GET", pathAlbum + "/cells", { game });
  const set = await call(h, "POST", pathAlbum + ":set-cells", {
    game,
    body: { changes: [{ cell_id: cells.body.cells[0].id, expected_item_id: null, item_id: image }] },
  });
  expect(set.status, JSON.stringify(set.body)).toBeLessThan(300);
  const head = await call(h, "GET", pathAlbum, { game });
  const pub = await call(h, "POST", pathAlbum + ":publish", { game, ifMatch: head.etag as string });
  expect(pub.status, JSON.stringify(pub.body)).toBeLessThan(300);
  const accepted = await call(h, "POST", pathAlbum + ":export", { game, body: {} });
  const exported = await settled(h, accepted.body.id, game);
  expect(exported.state, JSON.stringify(exported.failure)).toBe("SUCCEEDED");
  const downloaded = await h.app.inject({
    method: "GET",
    url: `/api/games/${game}/jobs/${exported.id}/files/${encodeURIComponent(exported.result.files[0].name)}`,
    headers: HOST,
  });
  const index = JSON.parse(new TextDecoder().decode(readZip(downloaded.rawPayload)["asset-pack.json"]));
  expect(index.entries[0].extensions[game].model_image).toMatchObject({
    model: id,
    bake: r.id,
    item: image,
    details: metadata.delivery,
    sha256: hash(skin.bytes),
  });
  for (const protectedId of [image, id]) {
    const detail = await call(h, "GET", `/items/${protectedId}`, { game });
    expect(detail.body.actions.delete.allowed).toBe(false);
    const denied = await call(h, "DELETE", `/items/${protectedId}`, { game });
    expect(denied.status).toBe(409);
    expect(denied.body.holders).toContainEqual(expect.objectContaining({ kind: "ALBUM", id: album }));
  }
  const batch = await call(h, "POST", "/items:batch-delete", { game, body: { item_ids: [id, image] } });
  expect(batch.body.results.map((v: { status: number }) => v.status)).toEqual([409, 409]);
  const deleted = await call(h, "DELETE", pathAlbum, {
    game,
    ifMatch: (await call(h, "GET", pathAlbum, { game })).etag as string,
  });
  expect(deleted.status, JSON.stringify(deleted.body)).toBe(204);
  expect((await call(h, "DELETE", `/items/${id}`, { game })).status).toBe(204);
  expect((await post(metadata)).body.code).toBe("ITEM_DELETED");
});
