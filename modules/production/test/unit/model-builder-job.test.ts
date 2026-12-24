import type { FilesLeafContext } from "@erp4/jobs";
import { sha256Hex, type Tx } from "@erp4/platform";
import { defineGame, defineJob, type GameDeclaration, modelAsset, z } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { expect, test, vi } from "vitest";
import type { ProductionDeps } from "../../application/ports.ts";
import type { ImageInspector } from "../../domain/image-labels.ts";
import { gameJobTypes, MODEL_RENDER_QUEUE } from "../../interface/game-jobs.ts";

const imageId = `sha256:${"a".repeat(64)}`;
const labelled = (source = "b".repeat(64)) =>
  vi.fn<ImageInspector>(async () => ({ state: "found", labels: { "erp4.source_sha256": source } }));
const params = { name: "小巴", paint: "CORAL", luggage: true };
const job = defineJob({
  type: "lab.build",
  title: "建模",
  description: "建模",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "model_asset",
  max_items: 1,
  model_builder: {
    id: "coach",
    version: 1,
    source_sha256: "b".repeat(64),
    params: (p) => ({ paint: p.paint, luggage: p.luggage }),
  },
  params: z.strictObject({ name: z.string(), paint: z.enum(["CORAL", "TEAL"]), luggage: z.boolean() }),
  execute: async (ctx, p) => {
    if (!ctx.buildModel) throw new Error("missing builder");
    return {
      items: [
        {
          attributes: { name: p.name, origin: "lab/coach@1", license: "project" },
          content: { bytes: await ctx.buildModel(), media_type: "model/gltf-binary" },
        },
      ],
    };
  },
});

function glb() {
  const json = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  };
  const raw = new TextEncoder().encode(JSON.stringify(json));
  const length = Math.ceil(raw.length / 4) * 4;
  const bytes = new Uint8Array(length + 64);
  const view = new DataView(bytes.buffer);
  for (const [offset, value] of [
    [0, 0x46546c67],
    [4, 2],
    [8, bytes.length],
    [12, length],
    [16, 0x4e4f534a],
    [20 + length, 36],
    [24 + length, 0x004e4942],
  ] as const)
    view.setUint32(offset, value, true);
  bytes.fill(32, 20, 20 + length);
  bytes.set(raw, 20);
  return bytes;
}

function setup(declaration = job) {
  const bytes = glb();
  const tx = {} as Tx;
  const pixels = new Uint8Array(512 * 512 * 4);
  pixels[1003] = 255;
  const preview = encodePng({ width: 512, height: 512, data: pixels });
  const blender = {
    imageId,
    inspect: labelled(),
    run: vi.fn(async (_id: string, glb: Uint8Array) => (glb.length ? preview : bytes)),
  };
  const items = {
    saveRender: vi.fn(),
    contentMaxBytes: () => 64 * 1024 * 1024,
    registerBlob: vi.fn(async () => undefined),
    putBlob: vi.fn(async (content: Uint8Array, media_type: string) => ({
      sha256: sha256Hex(content),
      size_bytes: content.length,
      media_type,
    })),
    createItems: vi.fn(async () => ["created"]),
  };
  const game = defineGame({
    id: "lab",
    title: "实验",
    products: [modelAsset],
    jobs: [declaration],
  });
  const deps = {
    blender,
    items,
    games: { lockProducts: vi.fn(async () => undefined) },
    images: { pinEvidence: async () => [] },
    audio: { pinEvidence: async () => [] },
    database: { transaction: async (fn: (tx: Tx) => unknown) => fn(tx) },
    registry: { games: [game], game: () => game },
  } as unknown as ProductionDeps;
  const type = gameJobTypes(deps)[0];
  if (type?.execution !== "LEAF" || !type.admit || !type.commit) throw new Error("expected production leaf");
  const admit = () => type.admit?.(tx, { game_id: "lab", type: type.type, params, parent: null });
  const context = (basis: Record<string, unknown>) =>
    ({
      job_id: "job",
      game_id: "lab",
      params,
      basis,
      now: () => new Date(0),
      signal: new AbortController().signal,
      log: {},
    }) as FilesLeafContext<typeof params>;
  const success = (basis: Record<string, unknown>, result: unknown) => ({
    job_id: "job",
    game_id: "lab",
    attempt: 1,
    params,
    basis,
    result,
  });
  return { type, admit, context, success, bytes, blender, items, deps, tx, game };
}

test("one model uses the shared queue, measured storage and existing producer commit", async () => {
  const f = setup();
  expect(f.type.queue).toBe(MODEL_RENDER_QUEUE.name);
  expect(f.type.timeout_ms).toBe(160000);
  const basis = (await f.admit())?.basis ?? {};
  expect(basis).toMatchObject({
    model_build: { game_id: "lab", builder_id: "coach", params: { paint: "CORAL", luggage: true } },
  });
  const stored = await f.type.execute(f.context(basis), params);
  expect(stored).toMatchObject({
    items: [
      { attributes: { mesh_count: 1, material_count: 0, primitive_count: 1 }, content: { sha256: sha256Hex(f.bytes) } },
    ],
  });
  expect(f.items.registerBlob).toHaveBeenCalledTimes(2);
  const result = await f.type.commit?.(f.tx, f.success(basis, stored));
  expect(result).toMatchObject({ outputs: [{ ref_kind: "ITEM", ref_id: "created" }] });
  expect(f.items.saveRender).toHaveBeenCalledWith(
    f.tx,
    "lab",
    expect.objectContaining({
      id: "job",
      model_id: "created",
      recipe: expect.objectContaining({ purpose: "PREVIEW" }),
      model_sha256: sha256Hex(f.bytes),
    }),
  );
  expect(f.items.createItems).toHaveBeenCalledWith(
    f.tx,
    expect.objectContaining({ producer_job_id: "job", product_id: "model_asset", game_id: "lab" }),
  );
});

test("invalid output is rejected before any blob or item persistence", async () => {
  const f = setup();
  const basis = (await f.admit())?.basis ?? {};
  f.blender.run.mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
  await expect(f.type.execute(f.context(basis), params)).rejects.toMatchObject({ code: "PRODUCTION_OUTPUT_INVALID" });
  expect(f.items.registerBlob).not.toHaveBeenCalled();
  expect(f.items.putBlob).not.toHaveBeenCalled();
  expect(f.items.createItems).not.toHaveBeenCalled();
});

test("environment changes fail before execution or committing a previously stored output", async () => {
  const f = setup();
  const basis = (await f.admit())?.basis ?? {};
  const stored = await f.type.execute(f.context(basis), params);
  f.blender.imageId = `sha256:${"c".repeat(64)}`;
  await expect(f.type.commit?.(f.tx, f.success(basis, stored))).rejects.toMatchObject({
    code: "PRODUCTION_RENDER_FAILED",
  });
  f.blender.run.mockClear();
  await expect(f.type.execute(f.context(basis), params)).rejects.toMatchObject({ code: "PRODUCTION_RENDER_FAILED" });
  expect(f.blender.run).not.toHaveBeenCalled();
  expect(f.items.createItems).not.toHaveBeenCalled();
});

test("missing deployment and a mismatched game cannot admit builds", async () => {
  const f = setup();
  const { blender: _, ...unconfigured } = f.deps;
  const type = gameJobTypes(unconfigured)[0];
  await expect(type?.admit?.(f.tx, { game_id: "lab", type: "lab.build", params, parent: null })).rejects.toMatchObject({
    code: "VALIDATION_FAILED",
  });
  await expect(f.type.admit?.(f.tx, { game_id: "other", type: "lab.build", params, parent: null })).rejects.toThrow(
    /admitted under/,
  );
  expect(f.items.createItems).not.toHaveBeenCalled();
  expect(f.blender.inspect).not.toHaveBeenCalled();
});

test("ordinary tasks never receive the builder capability and invalid builder shapes cannot assemble", async () => {
  const { model_builder: _, ...ordinary } =
    job.kind === "PRODUCTION"
      ? job
      : (() => {
          throw new Error("production");
        })();
  const execute = vi.fn(async (ctx: unknown) => {
    expect(ctx).not.toHaveProperty("buildModel");
    return {
      items: [
        {
          attributes: { name: "m", origin: "lab", license: "project" },
          content: { bytes: glb(), media_type: "model/gltf-binary" },
        },
      ],
    };
  });
  const f = setup({ ...ordinary, execution: "LEAF", execute });
  await f.type.execute(f.context({}), params);
  expect(f.blender.run).not.toHaveBeenCalled();
  for (const patch of [
    { max_items: 2 },
    { product: "other" },
    { model_render_source: true },
    { model_builder: { ...job.model_builder, source_sha256: "bad" } },
  ]) {
    const game = { ...f.game, jobs: [{ ...job, ...patch }] } as GameDeclaration;
    expect(() => gameJobTypes({ ...f.deps, registry: { ...f.deps.registry, games: [game] } })).toThrow();
  }
});

test("retry identity follows deployed builder and image changes", () => {
  const f = setup();
  const original = f.type.codeVersion;
  expect(original).toBeTruthy();
  expect(gameJobTypes(f.deps)[0]?.codeVersion).toBe(original);
  f.blender.imageId = `sha256:${"f".repeat(64)}`;
  expect(gameJobTypes(f.deps)[0]?.codeVersion).not.toBe(original);
  if (job.kind !== "PRODUCTION" || !job.model_builder) throw new Error("expected a model builder");
  const other = setup({ ...job, model_builder: { ...job.model_builder, source_sha256: "e".repeat(64) } });
  expect(other.type.codeVersion).not.toBe(original);
});

test("a baked image and its model share a producer, one source and the exact original bytes", async () => {
  const f = setup();
  if (job.kind !== "PRODUCTION" || !job.model_builder) throw Error("expected builder");
  const data = new Uint8Array(4 * 4 * 4);
  data[23] = 255;
  const png = encodePng({ width: 4, height: 4, data });
  const pair = Buffer.concat([f.bytes, png]);
  const run = vi.fn(async () => pair);
  const saveBake = vi.fn();
  const bakeJob = defineJob({
    type: "lab.bake",
    title: "烘焙",
    description: "产出原图",
    kind: "PRODUCTION",
    execution: "LEAF",
    product: "picture",
    max_items: 1,
    params: job.params,
    model_builder: {
      ...job.model_builder,
      bake: { operation: "LABEL", modelAttributes: () => ({ name: "模型", origin: "lab", license: "own" }) },
    },
    async execute(ctx) {
      if (!ctx.readModelRender || ctx.buildModel) throw Error("wrong capability");
      const { png } = await ctx.readModelRender();
      return { items: [{ attributes: {}, content: { media_type: "image/png", bytes: png } }] };
    },
  });
  const game = defineGame({
    ...f.game,
    products: [
      modelAsset,
      {
        id: "picture",
        title_attribute: "name",
        title: "图",
        description: "图",
        attributes: [],
        media: { content: ["image/png"] },
        sources: [{ role: "model", title: "模型", product: "model_asset", required: false, production_only: true }],
      },
    ],
    jobs: [bakeJob],
  });
  const deps = {
    ...f.deps,
    items: { ...f.deps.items, saveBake },
    bake: { imageId, inspect: labelled(), run },
    registry: { ...f.deps.registry, games: [game], game: () => game },
  };
  const type = gameJobTypes(deps)[0];
  if (type?.execution !== "LEAF" || !type.admit || !type.commit) throw Error("expected leaf");
  const basis = (await type.admit(f.tx, { game_id: "lab", type: type.type, params, parent: null })).basis ?? {};
  const stored = await type.execute(f.context(basis), params);
  expect(f.blender.run).not.toHaveBeenCalled();
  expect(run).toHaveBeenCalledOnce();
  f.items.createItems.mockResolvedValueOnce(["model"]).mockResolvedValueOnce(["picture"]);
  const result = await type.commit(f.tx, f.success(basis, stored));
  expect(result.outputs?.map((o) => o.ref_id)).toEqual(["picture", "model"]);
  expect(f.items.createItems).toHaveBeenNthCalledWith(
    2,
    f.tx,
    expect.objectContaining({
      producer_job_id: "job",
      product_id: "picture",
      items: [expect.objectContaining({ sources: [{ role: "model", position: null, item_id: "model" }] })],
    }),
  );
  expect(saveBake).toHaveBeenCalledWith(
    f.tx,
    "lab",
    expect.objectContaining({
      model_id: "model",
      model_sha256: sha256Hex(f.bytes),
      recipe: expect.objectContaining({
        original_item_id: "picture",
        operation: "LABEL",
        pixel_width: 4,
        pixel_height: 4,
      }),
      content: expect.objectContaining({ sha256: sha256Hex(png) }),
    }),
  );
  for (const bad of [
    pair.subarray(0, 11),
    pair.subarray(0, f.bytes.length + 10),
    Buffer.concat([f.bytes, encodePng({ width: 4, height: 4, data: new Uint8Array(64) })]),
    Buffer.concat([f.bytes, encodePng({ width: 4, height: 4, data: new Uint8Array(64).fill(255) })]),
  ]) {
    run.mockResolvedValueOnce(bad);
    await expect(type.execute(f.context(basis), params)).rejects.toMatchObject({ code: "PRODUCTION_OUTPUT_INVALID" });
  }
  expect(saveBake).toHaveBeenCalledOnce();
});

test("a builder cannot succeed with an invalid preview", async () => {
  const f = setup();
  const basis = (await f.admit())?.basis ?? {};
  f.blender.run.mockResolvedValueOnce(f.bytes).mockResolvedValueOnce(new Uint8Array([1]));
  await expect(f.type.execute(f.context(basis), params)).rejects.toMatchObject({ code: "PRODUCTION_OUTPUT_INVALID" });
  expect(f.items.createItems).not.toHaveBeenCalled();
  expect(f.items.saveRender).not.toHaveBeenCalled();
});

test("a changed image label is refused at execution without inspecting during admission", async () => {
  const f = setup();
  f.blender.inspect = labelled("9".repeat(64));
  const basis = (await f.admit())?.basis ?? {};
  expect(f.blender.inspect).not.toHaveBeenCalled();
  await expect(f.type.execute(f.context(basis), params)).rejects.toMatchObject({
    code: "PRODUCTION_BUILDER_IMAGE_INVALID",
    detail: expect.stringContaining(imageId),
  });
  expect(f.blender.run).not.toHaveBeenCalled();
  expect(f.items.putBlob).not.toHaveBeenCalled();
});

test("series binds distinct operations to the same model and refuses reordered bytes before commit", async () => {
  const f = setup();
  if (job.kind !== "PRODUCTION" || !job.model_builder) throw Error("expected builder");
  const pixels = new Uint8Array(4 * 4 * 4);
  pixels[23] = 255;
  const drive = encodePng({ width: 4, height: 4, data: pixels });
  pixels[27] = 255;
  const portrait = encodePng({ width: 4, height: 4, data: pixels });
  const run = vi.fn(async (_id: string, input: Uint8Array, request: Uint8Array) => {
    const { operation } = JSON.parse(new TextDecoder().decode(request));
    if (operation === "BUILD") return f.bytes;
    expect(input).toEqual(f.bytes);
    return operation === "DRIVE" ? drive : portrait;
  });
  const saveBake = vi.fn();
  let reverse = true;
  const bakeJob = defineJob({
    type: "lab.bake",
    title: "制作",
    description: "按角色制作",
    kind: "PRODUCTION",
    execution: "LEAF",
    product: "picture",
    max_items: 2,
    params: job.params,
    model_builder: {
      ...job.model_builder,
      series: {
        operations: ["DRIVE", "PORTRAIT"],
        modelAttributes: () => ({ name: "模型", origin: "lab", license: "own" }),
      },
    },
    async execute(ctx) {
      if (!ctx.modelSeries) throw Error("missing series");
      const list = [...ctx.modelSeries];
      return {
        items: (reverse ? list.reverse() : list).map(({ png }) => ({
          attributes: {},
          content: { media_type: "image/png", bytes: png },
        })),
      };
    },
  });
  const game = defineGame({
    ...f.game,
    products: [
      modelAsset,
      {
        id: "picture",
        title_attribute: "name",
        title: "图",
        description: "图",
        attributes: [],
        media: { content: ["image/png"] },
        sources: [{ role: "model", title: "模型", product: "model_asset", required: false, production_only: true }],
      },
    ],
    jobs: [bakeJob],
  });
  const deps = {
    ...f.deps,
    items: { ...f.deps.items, saveBake },
    builders: new Map([["b".repeat(64), { imageId, inspect: labelled(), run }]]),
    registry: { ...f.deps.registry, games: [game], game: () => game },
  };
  const type = gameJobTypes(deps)[0];
  if (type?.execution !== "LEAF" || !type.admit || !type.commit) throw Error("expected leaf");
  const basis = (await type.admit(f.tx, { game_id: "lab", type: type.type, params, parent: null })).basis ?? {};

  await expect(type.execute(f.context(basis), params)).rejects.toMatchObject({ code: "PRODUCTION_OUTPUT_INVALID" });
  expect(f.items.createItems).not.toHaveBeenCalled();
  reverse = false;
  run.mockResolvedValueOnce(f.bytes).mockResolvedValueOnce(drive).mockResolvedValueOnce(new Uint8Array());
  await expect(type.execute(f.context(basis), params)).rejects.toMatchObject({ code: "PRODUCTION_OUTPUT_INVALID" });
  expect(f.items.createItems).not.toHaveBeenCalled();
  expect(saveBake).not.toHaveBeenCalled();
  const stored = await type.execute(f.context(basis), params);
  f.items.createItems.mockResolvedValueOnce(["model"]).mockResolvedValueOnce(["a", "b"]);
  const result = await type.commit(f.tx, f.success(basis, stored));
  expect(result.outputs?.map((o) => o.ref_id)).toEqual(["a", "b", "model"]);
  expect(
    saveBake.mock.calls.map((call) => [call[2].model_id, call[2].recipe.operation, call[2].recipe.original_item_id]),
  ).toEqual([
    ["model", "DRIVE", "a"],
    ["model", "PORTRAIT", "b"],
  ]);
});

test("root and child admission freeze a configured image without runtime calls", async () => {
  const f = setup();
  const parent = { job_id: "parent", basis: {} };
  for (const root of [true, false]) {
    const decision = await f.type.admit?.(f.tx, {
      game_id: "lab",
      type: f.type.type,
      params,
      parent: root ? null : parent,
    });
    expect(decision?.basis).toMatchObject({ model_build: { image_id: imageId } });
  }
  expect(f.blender.inspect).not.toHaveBeenCalled();
  expect(f.blender.run).not.toHaveBeenCalled();
});

test("each new execution checks Docker again and recovery does not require readmission", async () => {
  const f = setup();
  const basis = (await f.admit())?.basis ?? {};
  f.blender.inspect.mockResolvedValueOnce({ state: "unavailable" });
  await expect(f.type.execute(f.context(basis), params)).rejects.toMatchObject({
    code: "PRODUCTION_BUILDER_UNAVAILABLE",
  });
  expect(f.blender.run).not.toHaveBeenCalled();
  expect(f.items.putBlob).not.toHaveBeenCalled();
  await expect(f.type.execute(f.context(basis), params)).resolves.toHaveProperty("items");
  expect(f.blender.inspect).toHaveBeenCalledTimes(2);
});

test("cancellation during image inspection never starts Blender or stores output", async () => {
  const f = setup();
  const basis = (await f.admit())?.basis ?? {};
  const controller = new AbortController();
  f.blender.inspect.mockImplementationOnce(async () => {
    controller.abort();
    return { state: "found", labels: { "erp4.source_sha256": "b".repeat(64) } };
  });
  const context = { ...f.context(basis), signal: controller.signal };
  await expect(f.type.execute(context, params)).rejects.toThrow();
  expect(f.blender.run).not.toHaveBeenCalled();
  expect(f.items.putBlob).not.toHaveBeenCalled();
  expect(f.items.createItems).not.toHaveBeenCalled();
});
