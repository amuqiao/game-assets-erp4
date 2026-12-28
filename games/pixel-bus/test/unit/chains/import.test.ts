// 导入成品（B2-0020）：逐格保留，受理前核对全部准入判据，来源记录只进报告。
import { createHash } from "node:crypto";
import { encodePng } from "@erp4/sdk/png";
import { attachPngTrace } from "@erp4/sdk/png/trace";
import { attributeIssuesOf } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artwork } from "../../../module.ts";
import { artworkPng, readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { artImport, artImportBatch, IMPORT } from "../../../src/server/art/chains/import/index.ts";
import { runLeaf } from "../support/jobs.ts";
import { PRESET_SIZES, presetGrid } from "../support/presets.ts";

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const paramsOf = (image: Uint8Array, extra: Record<string, unknown> = {}) => ({
  image: b64(image),
  title: "测试画",
  source: "单元测试合成图",
  ...extra,
});
const run = async (image: Uint8Array, extra: Record<string, unknown> = {}) => {
  const item = (await runLeaf(artImport, paramsOf(image, extra))).items[0];
  if (!item) throw new Error("missing artwork");
  return item;
};
const problem = (image: Uint8Array, extra: Record<string, unknown> = {}) =>
  artImport.params
    .safeParse(paramsOf(image, extra))
    .error?.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("\n");
const rowsOf = (bytes: Uint8Array) => {
  const read = readArtworkPng(bytes);
  if ("problems" in read) throw new Error(read.problems.join("；"));
  return read.grid.rows;
};
const reportOf = (item: Awaited<ReturnType<typeof run>>) => new TextDecoder().decode(item.report?.bytes);

function traced(changes: Record<string, unknown> = {}) {
  const png = artworkPng(presetGrid("s17x18"));
  const sha256 = createHash("sha256").update(png).digest("hex");
  const board = { width: 17, height: 18 };
  return attachPngTrace(png, {
    format: "bead-output@1",
    source: { id: "library/cat-black", sha256 },
    sha256,
    revision: "rev-7",
    digest: sha256,
    recipe: "exact-grid",
    engine: "fixture",
    frame: { x: 0, y: 0, ...board },
    board,
    settings: { fit: "cover", maxColors: 10, outline: 0 },
    ...changes,
  });
}

describe("art_import", () => {
  test("every registered size is recognised from the picture and kept cell for cell", async () => {
    for (const key of PRESET_SIZES) {
      const grid = presetGrid(key);
      const item = await run(artworkPng(grid));
      expect(item.attributes).toMatchObject({
        usage: "production",
        source_kind: "imported",
        chain: IMPORT.key,
        title: "测试画",
        size: key,
      });
      expect(rowsOf(item.content.bytes)).toEqual(grid.rows);
      expect(attributeIssuesOf(artwork, item.attributes)).toEqual([]);
      expect(artwork.validate_content?.(item.content.bytes, item.attributes)).toEqual([]);
      expect(reportOf(item)).toContain("单元测试合成图");
    }
  });

  test("a picture that cannot be used is refused before a job exists, with the reason", () => {
    const { width, height, rows } = presetGrid("s38x52");
    expect(problem(new Uint8Array([1, 2, 3]))).toMatch(/^image: 不是可读的 PNG/);
    expect(problem(artworkPng({ width, height, rows: rows.map(() => ".".repeat(width)) }))).toContain("没有一颗珠子");
    const half = rows.map((row, y) => (y < height / 2 ? ".".repeat(width) : row));
    expect(problem(artworkPng({ width, height, rows: half }))).toContain("空格");
    const flat = rows.map(() => (rows[0] as string).charAt(0).repeat(width));
    expect(problem(artworkPng({ width, height, rows: flat }))).toContain("颜色不足");
  });

  test("other dimensions and colors outside the game palette are never adjusted", () => {
    const pixels = (width: number, height: number, rgba: number[]) =>
      encodePng({ width, height, data: new Uint8Array(width * height * 4).map((_, i) => rgba[i % 4] as number) });
    expect(problem(pixels(76, 104, [255, 255, 255, 255]))).toContain("76×104");
    expect(problem(pixels(38, 52, [1, 2, 3, 128]))).toContain("调色板");
  });

  test("a declared size must match the picture", () => {
    const png = artworkPng(presetGrid("s17x18"));
    expect(problem(png, { size: "s17x18" })).toBeUndefined();
    expect(problem(png, { size: "s38x52" })).toContain("尺寸");
  });

  test("composition decides whether empty cells are allowed", async () => {
    const grid = presetGrid("s24x28");
    const png = artworkPng({ ...grid, rows: grid.rows.map((row, i) => (i === 0 ? `.${row.slice(1)}` : row)) });
    const item = await run(png, { composition: "SUBJECT" });
    expect(item.attributes).toMatchObject({ size: "s24x28", transparent: true });
    expect(rowsOf(item.content.bytes)[0]?.startsWith(".")).toBe(true);
    expect(problem(png)).toContain("空格");
  });

  test("a trace from the drawing tool needs no stock item: it goes to the report, the cells stay the same", async () => {
    const item = await run(traced());
    expect(rowsOf(item.content.bytes)).toEqual(presetGrid("s17x18").rows);
    for (const part of ["library/cat-black", "rev-7", "exact-grid"]) expect(reportOf(item)).toContain(part);
  });

  test("a trace that does not describe this picture is refused", async () => {
    expect(problem(traced({ sha256: "0".repeat(64) }))).toContain("不一致");
    expect(problem(traced({ board: { width: 38, height: 52 } }))).toContain("选区");
    expect(problem(traced({ format: "bead-output@9" }))).toContain("来源记录");
  });
});

describe("art_import_batch", () => {
  const entry = (key: (typeof PRESET_SIZES)[number]) => ({ image: b64(artworkPng(presetGrid(key))), title: key });
  const parse = (entries: unknown[]) =>
    artImportBatch.params.safeParse({ entries, source: "一批", usage: "benchmark" });

  test("the batch requires exactly one source of pictures", () => {
    for (const input of [{}, { entries: [] }, { archive: "AAAA" }, { archive: "AAAA", entries: [entry("s17x18")] }]) {
      const result = artImportBatch.params.safeParse({ ...input, source: "批量测试" });
      expect(result.error?.issues[0]?.path).toEqual(["archive"]);
    }
  });

  test("plans one import per picture with the shared source and usage", () => {
    if (artImportBatch.kind !== "BATCH") throw new Error("expected a batch");
    const parsed = parse(PRESET_SIZES.map(entry));
    const plan = artImportBatch.plan(parsed.data as never);
    expect(plan.map((p) => artImport.params.parse(p))).toMatchObject(
      PRESET_SIZES.map((size) => ({ size, title: size, source: "一批", usage: "benchmark" })),
    );
  });

  test("one unusable picture refuses the whole batch and names the entry", () => {
    const refused = parse([entry("s17x18"), { ...entry("s17x18"), image: "AAAA" }]);
    expect(refused.error?.issues.map((issue) => issue.path)).toEqual([["entries", 1, "image"]]);
  });
});
