import { decodePng, encodePng } from "@erp4/sdk/png";
import { expect, test } from "vitest";
import { artworkPng, readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { artProcess, artProcessBatch } from "../../../src/server/art/chains/process/index.ts";
import { cropTool } from "../../../src/server/tools/art-crop-candidates.ts";
import { preview as localPreview, readings, sample } from "../../../src/shared/artwork/crop.ts";
import { runLeaf } from "../support/jobs.ts";
import { PRESET_SIZES, presetGrid } from "../support/presets.ts";

const params = {
  title: "小岛",
  source: "自绘",
  size: "s17x18",
  x: 2,
  y: 1,
  image: Buffer.from(artworkPng(presetGrid("s38x52"))).toString("base64"),
};
test("crop accepts one source, requires credit and forbids out-of-bounds frames", () => {
  for (const patch of [
    { painting: "id" },
    { parent: "id" },
    { source: "" },
    { x: -1 },
    { x: 22 },
    { image: undefined },
    { size: "s13x13" },
  ])
    expect(artProcess.params.safeParse({ ...params, ...patch }).success).toBe(false);
  expect(artProcessBatch.params.safeParse({ entries: [params, { ...params, x: -1 }] }).success).toBe(false);
});
test("preview is the exact grid produced for each registered frame and retains color keys", async () => {
  for (const size of PRESET_SIZES) {
    const grid = presetGrid(size);
    const image = Buffer.from(
      artworkPng({ ...grid, width: grid.width + 2, rows: grid.rows.map((r) => `a${r}b`) }),
    ).toString("base64");
    const crop = { image, x: 1, y: 0, size: size };
    const preview = cropTool.run(cropTool.input.parse({ ...crop, suggest: true }));
    expect(preview.rows).toEqual(grid.rows);
    expect(preview.problems).toEqual([]);
    expect(preview.candidates.length).toBeGreaterThan(0);
    const item = (await runLeaf(artProcess, { ...params, ...crop })).items[0];
    if (!item) throw Error("Missing crop");
    expect(readArtworkPng(item.content.bytes)).toMatchObject({ grid: { rows: grid.rows } });
    expect(item.attributes.chain).toBe("art_process");
  }
});

test("mapping and merging are separate and opt-in, never implied by a smaller frame", async () => {
  const base = presetGrid("s17x18");
  const double = base.rows.flatMap((r) => Array(2).fill([...r].map((k) => k + k).join("")));
  const image = Buffer.from(artworkPng({ width: 34, height: 36, rows: double })).toString("base64");
  const frame = { size: base.size, x: 0, y: 0, scale: 2, image };
  expect(artProcess.params.safeParse({ ...params, ...frame }).success).toBe(false);
  const sampled = cropTool.run(cropTool.input.parse({ ...frame, map: true }));
  expect(sampled.rows).toEqual(base.rows);
  expect(sampled.merges).toEqual([]);
  const crowded = {
    ...params,
    x: 0,
    y: 0,
    image: Buffer.from(artworkPng({ width: 17, height: 18, rows: Array(18).fill("afjJBYKNaafjJBYKN") })).toString(
      "base64",
    ),
  };
  const before = cropTool.run(cropTool.input.parse(crowdedInput(crowded.image)));
  expect(before.problems.length).toBeGreaterThan(0);
  expect(before.merges).toEqual([]);
  expect(artProcess.params.safeParse(crowded).success).toBe(false);
  const after = cropTool.run(cropTool.input.parse({ ...crowdedInput(crowded.image), merge: true }));
  expect(after.problems).toEqual([]);
  expect(after.merges.length).toBeGreaterThan(0);
  const produced = await runLeaf(artProcess, { ...crowded, merge: true });
  if (!produced.items[0]) throw Error("Missing merged crop");
  expect(readArtworkPng(produced.items[0].content.bytes)).toMatchObject({ grid: { rows: after.rows } });
  function crowdedInput(image: string) {
    return { image, x: 0, y: 0, size: base.size };
  }
});
test("a registered level picture cannot change usage or be resampled", () => {
  const parent = { parent: "id", title: "取景", x: 0, y: 0, size: "s17x18" };
  expect(artProcess.params.safeParse(parent).success).toBe(true);
  for (const patch of [{ map: true }, { usage: "production" }, { painting: "other" }, { source: "copy" }]) {
    expect(artProcess.params.safeParse({ ...parent, ...patch }).success).toBe(false);
  }
});

test("edits use output cell coordinates after sampling, and preview and production agree", async () => {
  const grid = presetGrid("s17x18");
  const image = Buffer.from(artworkPng(grid)).toString("base64");
  const before = grid.rows.join("");
  const color = [...before].find((c) => c !== before[0] && c !== ".");
  const edit = { x: 0, y: 0, color };
  const frame = { image, size: grid.size, x: 0, y: 0, edits: [edit] };
  const preview = cropTool.run(cropTool.input.parse(frame));
  expect(preview.rows.join("")).toBe(color + before.slice(1));
  const item = (await runLeaf(artProcess, { ...params, ...frame })).items[0];
  if (!item) throw Error("Missing edited crop");
  expect(readArtworkPng(item.content.bytes)).toMatchObject({ grid: { rows: preview.rows } });
  for (const edits of [[edit, edit], [{ ...edit, x: 17 }], [{ ...edit, color: "!" }]])
    expect(artProcess.params.safeParse({ ...params, ...frame, edits }).success).toBe(false);
});

test("the optional merge cap belongs to the target format, before manual edits", () => {
  const grid = presetGrid("s17x18");
  const frame = { size: grid.size, image: Buffer.from(artworkPng(grid)).toString("base64"), x: 0, y: 0, limit: 2 };
  expect(artProcess.params.safeParse({ ...params, ...frame }).success).toBe(false);
  expect(artProcess.params.safeParse({ ...params, ...frame, limit: 7, merge: true }).success).toBe(false);
  const preview = cropTool.run(cropTool.input.parse({ ...frame, merge: true }));
  expect(preview.colors).toBe(2);
});

test("preview readings use four neighbors, exclude empty cells and expose actual nearest colors", () => {
  const a = readings({ width: 3, height: 3, rows: ["aa.", ".af", "a.f"] });
  expect(a).toMatchObject({
    beads: 6,
    regions: 3,
    largest: 3,
    singles: 1,
    single_cells: [6],
    pairs: [{ a: "a", b: "f" }],
  });
  expect(a.pairs[0]?.delta_e).toBeGreaterThan(a.threshold);
  const b = readings({ width: 2, height: 1, rows: ["KN"] });
  expect(b.pairs[0]?.delta_e).toBeLessThan(b.threshold);
  expect(readings({ width: 2, height: 1, rows: [".."] })).toMatchObject({
    beads: 0,
    largest: 0,
    regions: 0,
    singles: 0,
    single_cells: [],
    pairs: [],
  });
});

test("local samples replay mapping, merges and edits exactly without the working PNG", async () => {
  const grid = presetGrid("s17x18");
  const doubled = grid.rows.flatMap((row) => Array(2).fill([...row].map((c) => c + c).join("")));
  const image = decodePng(artworkPng({ width: 34, height: 36, rows: doubled }));
  const frame = cropTool.input.parse({
    image: params.image,
    x: 0,
    y: 0,
    size: grid.size,
    scale: 2,
    map: true,
    merge: true,
    edits: [{ x: 0, y: 0, color: "a" }],
  });
  const { image: _, suggest: __, ...settings } = frame;
  const result = localPreview(image, settings);
  const raw = sample(image, settings);
  if (typeof raw === "string") throw Error(raw);
  const samples = { width: 3000, height: 2000, rgba: Buffer.from(raw).toString("base64") };
  const payload = { ...settings, x: 2350, y: 1940, title: "取景", source: "自绘", samples, expected_rows: result.rows };
  const [item] = (await runLeaf(artProcess, payload)).items;
  if (!item) throw Error("Missing output");
  expect(readArtworkPng(item.content.bytes)).toMatchObject({ grid: { rows: result.rows } });
  for (const bad of [
    { source: "" },
    { x: 2980 },
    { image: params.image },
    { samples: { ...samples, rgba: "AAAA" } },
    { expected_rows: ["wrong"] },
  ]) {
    expect(artProcess.params.safeParse({ ...payload, ...bad }).success).toBe(false);
  }
});

test("registered pre-crop uses original coordinates and stays within its selected area", async () => {
  const grid = presetGrid("s17x18");
  const source = decodePng(artworkPng(grid));
  const data = new Uint8Array(2051 * 18 * 4);
  for (let y = 0; y < 18; y++) data.set(source.data.subarray(y * 68, (y + 1) * 68), (2051 * y + 2034) * 4);
  const content = encodePng({ width: 2051, height: 18, data, max_dimension: 4096 });
  const painting = {
    item_id: "source",
    product: "source_artwork",
    media_type: "image/png",
    attributes: { name: "原图" },
    content,
  };
  const payload = {
    title: "取景",
    area: { x: 2033, y: 0, width: 18, height: 18 },
    x: 1,
    y: 0,
    size: grid.size,
    expected_rows: grid.rows,
  };
  const [item] = (await runLeaf(artProcess, payload, { inputs: { painting: [painting] } })).items;
  if (!item) throw Error("Missing output");
  expect(readArtworkPng(item.content.bytes)).toMatchObject({ grid: { rows: grid.rows } });
  expect(artProcess.params.safeParse({ ...payload, painting: "source", x: 2 }).success).toBe(false);
  await expect(
    runLeaf(artProcess, { ...payload, expected_rows: ["wrong"] }, { inputs: { painting: [painting] } }),
  ).rejects.toThrow(/格阵不一致/);
  await expect(
    runLeaf(artProcess, { ...payload, area: { ...payload.area, x: 2034 } }, { inputs: { painting: [painting] } }),
  ).rejects.toThrow(/超出原件/);
});

test("only eligible originals can produce delivery artwork and local trials stay experimental", async () => {
  const content = artworkPng(presetGrid("s17x18"));
  const crop = { title: "用途中继", x: 0, y: 0, size: "s17x18" };
  const local = { ...crop, image: Buffer.from(content).toString("base64"), source: "自绘" };
  expect(artProcess.params.safeParse({ ...local, usage: "production" }).success).toBe(false);
  expect((await runLeaf(artProcess, local)).items[0]?.attributes.usage).toBe("experiment");
  const fromPainting = (usage?: string, requested?: string) =>
    runLeaf(
      artProcess,
      { ...crop, usage: requested },
      {
        inputs: {
          painting: [
            {
              item_id: "painting",
              product: "source_artwork",
              media_type: "image/png",
              content,
              attributes: usage ? { usage } : {},
            },
          ],
        },
      },
    );
  for (const usage of ["benchmark", "experiment", undefined]) {
    expect((await fromPainting(usage)).items[0]?.attributes.usage).toBe(usage ?? "experiment");
    await expect(fromPainting(usage, "production")).rejects.toThrow(/只能/);
  }
  expect((await fromPainting("production")).items[0]?.attributes.usage).toBe("production");
  expect((await fromPainting("production", "experiment")).items[0]?.attributes.usage).toBe("experiment");
});
