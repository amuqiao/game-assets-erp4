// The item export's execution (I10) with in-memory rows and objects: one entry per item named by id and extension, the
// same items give the same bytes whatever their order (deterministic ZIP), the 512 MB bound judged on stored sizes
// before any byte is read, every missing or corrupted original listed at once, purged ids fail the Job, and an abort
// after packing writes nothing.
import type { FilesLeafContext } from "@erp4/jobs";
import { blobKey, deterministicZip, sha256Hex, type Tx, ZIP_TASK, type ZipTaskInput } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import { EXPORT_JOB_TYPE, type ExportParams } from "../../application/export-items.ts";
import type { BlobLedger, ExportIo, ItemRecord } from "../../application/ports.ts";
import type { ModelRender } from "../../contract/index.ts";
import { entryPath, exportBytes, ITEM_EXPORT_MAX_BYTES, levelOf } from "../../domain/export.ts";
import { itemsJobTypes } from "../../interface/jobs.ts";

const A = "0193a000-0000-7000-8000-00000000000a";
const B = "0193a000-0000-7000-8000-00000000000b";
const C = "0193a000-0000-7000-8000-00000000000c";

const text = (s: string) => new TextEncoder().encode(s);

function record(id: string, bytes: Uint8Array, mediaType: string, size = bytes.byteLength): ItemRecord {
  return {
    id,
    review_status: "PENDING",
    review_revision: 0,
    review_note: null,
    review_tags: [],
    game_id: "g",
    product_id: "card",
    attributes: {},
    content: { sha256: sha256Hex(bytes), size_bytes: size, media_type: mediaType },
    report: null,
    grade: "UNGRADED",
    recommended: false,
    producer_job_id: null,
    import_key: null,
    created_at: new Date(0),
    deleted_at: null,
  };
}

function setup(
  records: readonly ItemRecord[],
  objects: ReadonlyMap<string, Uint8Array>,
  renders: readonly ModelRender[] = [],
) {
  const reads: string[] = [];
  const written: { name: string; bytes: Uint8Array }[] = [];
  const tx = {} as Tx;
  let insideTransaction = false;
  const { types } = itemsJobTypes({
    database: {
      async transaction<T>(work: (current: Tx) => Promise<T>) {
        expect(insideTransaction).toBe(false);
        insideTransaction = true;
        try {
          return await work(tx);
        } finally {
          insideTransaction = false;
        }
      },
    },
    items: {
      rendersByIds: async (current) => {
        expect(insideTransaction).toBe(true);
        expect(current).toBe(tx);
        return renders;
      },
      records: async (current, _game, ids) => {
        expect(insideTransaction).toBe(true);
        expect(current).toBe(tx);
        return records.filter((r) => ids.includes(r.id));
      },
    },
    ledger: {} as BlobLedger,
    storage: {
      delete: async () => {
        throw new Error("Unexpected object deletion");
      },
    },
    readObject: async (key: string) => {
      expect(insideTransaction).toBe(false);
      reads.push(key);
      return objects.get(key) ?? null;
    },
  });
  const job = types.find((type) => type.type === EXPORT_JOB_TYPE);
  if (job?.execution !== "LEAF") throw new Error("Item export job missing");
  const execute = job.execute as (ctx: FilesLeafContext<ExportParams>, params: ExportParams) => Promise<unknown>;
  const controller = new AbortController();
  const run = (params: ExportParams, zip: ExportIo["zip"] = async (entries) => deterministicZip(entries)) =>
    execute(
      {
        review_status: "PENDING",
        review_revision: 0,
        review_note: null,
        review_tags: [],
        game_id: "g",
        signal: controller.signal,
        compute: (task: unknown, input: ZipTaskInput) => {
          expect(insideTransaction).toBe(false);
          expect(task).toBe(ZIP_TASK);
          return zip(input.entries.map((entry) => ({ ...entry, bytes: new Uint8Array(entry.bytes) })));
        },
        writeFile: async (name: string, mediaType: string, bytes: Uint8Array) => {
          expect(insideTransaction).toBe(false);
          written.push({ name, bytes });
          return { name, media_type: mediaType, size_bytes: bytes.byteLength };
        },
      } as unknown as FilesLeafContext<ExportParams>,
      params,
    );
  return { run, reads, written, controller };
}

const png = text("png-bytes");
const note = text("a note");
const items = [record(A, png, "image/png"), record(B, note, "text/plain"), record(C, png, "image/png")];
const objects = new Map(
  items.map((r) => [blobKey(r.content.sha256), r.content.sha256 === sha256Hex(png) ? png : note]),
);

describe("runItemExport", () => {
  test("one entry per item at the root, each original read once; the same items give the same bytes", async () => {
    const first = setup(items, objects);
    const result = await first.run({ item_ids: [A, B, C] });
    expect(result).toEqual({
      value: { item_count: 3 },
      files: [{ name: "items.zip", media_type: "application/zip", size_bytes: first.written[0]?.bytes.byteLength }],
    });
    expect(first.reads).toHaveLength(2);
    // Exactly these entries (names, bytes, levels), packed deterministically.
    expect(first.written[0]?.bytes).toEqual(
      deterministicZip([
        { path: `${A}.png`, bytes: png, level: 0 },
        { path: `${B}.txt`, bytes: note, level: 6 },
        { path: `${C}.png`, bytes: png, level: 0 },
      ]),
    );

    const second = setup(items, objects);
    await second.run({ item_ids: [C, B, A, A.toUpperCase()] });
    expect(second.written[0]?.bytes).toEqual(first.written[0]?.bytes);
  });

  test("a media type outside the file convention's list gets the extension bin", async () => {
    const odd = record(A, note, "application/x-unknown");
    const run = setup([odd], new Map([[blobKey(odd.content.sha256), note]]));
    await run.run({ item_ids: [A] });
    expect(run.written[0]?.bytes).toEqual(deterministicZip([{ path: `${A}.bin`, bytes: note, level: 6 }]));
  });

  test("over 512 MB of stored files fails before any byte is read", async () => {
    const big = [record(A, png, "image/png", ITEM_EXPORT_MAX_BYTES), record(B, note, "text/plain")];
    const run = setup(big, objects);
    await expect(run.run({ item_ids: [A, B] })).rejects.toMatchObject({
      code: "ITEM_EXPORT_TOO_LARGE",
    });
    expect(run.reads).toEqual([]);
  });

  test("missing or corrupted originals and purged ids fail with ITEM_CONTENT_MISSING listing every item", async () => {
    const broken = new Map([[blobKey(sha256Hex(png)), text("tampered")]]);
    const run = setup(items, broken);
    await expect(run.run({ item_ids: [A, B, C] })).rejects.toMatchObject({
      code: "ITEM_CONTENT_MISSING",
      detail: `件的原件不可用：${[A, B, C].join("、")}`,
    });
    const purged = setup(items.slice(0, 1), objects);
    await expect(purged.run({ item_ids: [A, B] })).rejects.toMatchObject({
      code: "ITEM_CONTENT_MISSING",
      detail: `件的原件不可用：${B}`,
    });
    expect(run.written).toEqual([]);
  });

  test("aborted after packing: nothing is written", async () => {
    const run = setup(items, objects);
    run.controller.abort(new Error("canceled"));
    await expect(run.run({ item_ids: [A] })).rejects.toThrow("canceled");
    expect(run.written).toEqual([]);
  });
});

describe("export rules", () => {
  test("entry names, levels and the bytes read", () => {
    expect(entryPath(A, "jpg")).toBe(`${A}.jpg`);
    expect([levelOf("image/png"), levelOf("text/plain")]).toEqual([0, 6]);
    expect(
      exportBytes([
        { sha256: "x", size_bytes: 3 },
        { sha256: "x", size_bytes: 3 },
        { sha256: "y", size_bytes: 4 },
      ]),
    ).toBe(7);
  });
});

describe("model handoff and render downloads", () => {
  const raw = text("glb");
  const model = {
    ...record(A, raw, "model/gltf-binary"),
    product_id: "model_asset",
    attributes: { name: "../bus", license: "自制", origin: "本机" },
  };
  const render = {
    id: B,
    model_id: A,
    name: "../../preview",
    model_sha256: model.content.sha256,
    recipe: {
      version: 1,
      purpose: "PREVIEW",
      projection: "ORTHOGRAPHIC",
      yaw_deg: 0,
      pitch_deg: 0,
      light: "STUDIO",
      pixel_width: 12,
      pixel_height: 12,
      transparent: true,
    },
    content: record(B, png, "image/png").content,
    image_id: `sha256:${"4".repeat(64)}`,
    created_at: new Date(0).toISOString(),
  } as const;
  const selection = {
    item_ids: [A],
    model_export: { kind: "HANDOFF", render_ids: [B], include_recipes: true },
  } as const;
  const env = () =>
    setup(
      [model],
      new Map([
        [blobKey(model.content.sha256), raw],
        [blobKey(render.content.sha256), png],
      ]),
      [render],
    );
  test("only selected images are fetched for renders; handoff includes model and parameters", async () => {
    const first = env();
    await first.run({
      item_ids: [A],
      model_export: { kind: "RENDERS", render_ids: [B], include_recipes: false },
    });
    expect(first.reads).toEqual([blobKey(render.content.sha256)]);
    expect(first.written[0]?.bytes).toEqual(
      deterministicZip([{ path: `${A}/renders/${B}.png`, bytes: png, level: 0 }]),
    );
    const second = env();
    const files = new Map<string, Uint8Array>();
    await second.run(selection, async (entries) => {
      for (const e of entries) files.set(e.path, e.bytes);
      return deterministicZip(entries);
    });
    expect([...files.keys()].sort()).toEqual([
      `${A}/model.glb`,
      `${A}/recipes/${B}.json`,
      `${A}/renders/${B}.png`,
      "manifest.json",
    ]);
    expect(JSON.parse(new TextDecoder().decode(files.get("manifest.json")))).toMatchObject({
      format: "erp4.model-handoff",
      models: [{ id: A, license: "自制", renders: [{ id: B, sha256: render.content.sha256 }] }],
    });
    expect(JSON.parse(new TextDecoder().decode(files.get(`${A}/recipes/${B}.json`)))).toEqual(render.recipe);
  });
  test("handoff rejects lost and corrupt bytes even when the render record still exists", async () => {
    for (const content of [null, text("bad-bytes")]) {
      const files = new Map([[blobKey(model.content.sha256), raw]]);
      if (content) files.set(blobKey(render.content.sha256), content);
      const s = setup([model], files, [render]);
      await expect(s.run(selection)).rejects.toMatchObject({ code: "ITEM_CONTENT_MISSING" });
      expect(s.written).toEqual([]);
    }
  });
  test("the expanded size counts identical GLBs separately before downloading any bytes", async () => {
    const large = { ...model, content: { ...model.content, size_bytes: Math.floor(ITEM_EXPORT_MAX_BYTES / 2) + 1 } };
    const s = setup([large, { ...large, id: C }], new Map(), [render]);
    await expect(s.run({ ...selection, item_ids: [C, A] })).rejects.toMatchObject({
      code: "ITEM_EXPORT_TOO_LARGE",
    });
    expect(s.reads).toEqual([]);
    expect(s.written).toEqual([]);
  });
  test("wrong owners, missing images and duplicates never produce a partial file", async () => {
    for (const rows of [[], [{ ...render, model_id: C }], [{ ...render, model_sha256: "0".repeat(64) }]]) {
      const s = setup([model], objects, rows);
      await expect(s.run(selection)).rejects.toThrow();
      expect(s.reads).toEqual([]);
      expect(s.written).toEqual([]);
    }
    const s = env();
    await expect(
      s.run({
        ...selection,
        model_export: { ...selection.model_export, render_ids: [B, B] },
      }),
    ).rejects.toThrow();
    expect(s.written).toEqual([]);
  });
});
