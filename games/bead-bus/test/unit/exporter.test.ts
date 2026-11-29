// The exporter `bead-bus.levels` (ADR-0026 §5, ADR-0030): every problem at once, located; a clean album exports the
// same bytes every time and follows the file convention.
import { createHash } from "node:crypto";
import { type ExportSnapshot, type ExportSnapshotItem, exportFileProblems } from "@erp4/sdk";
import { expect, test } from "vitest";
import { levelsExporter } from "../../module.ts";
import { levelFile, measuredFacts } from "../../src/server/index.ts";
import { buildLevel, buildVectors, levelRowByKey, type TestLevel } from "../../src/shared/index.ts";
import { randomGrid } from "./support/grids.ts";

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** A level item as the platform snapshots it, made for `rowKey` unless overridden. */
function levelItem(
  id: string,
  rowKey: string,
  seed: number,
  side: number,
  over: Partial<ExportSnapshotItem> = {},
  patch?: (l: TestLevel) => TestLevel,
): ExportSnapshotItem {
  const built = buildLevel(randomGrid(side, seed, 5), seed, levelRowByKey(rowKey));
  const level = patch === undefined ? built.level : patch(built.level);
  const content = levelFile(level).bytes;
  return {
    item_id: id,
    product: "level",
    title: `关卡 ${id}`,
    attributes: { title: `关卡 ${id}`, curve_key: rowKey, rank: 1, ...measuredFacts(built.level, built.stats) },
    grade: "UNGRADED",
    recommended: false,
    content,
    media_type: "application/json",
    sha256: sha(content),
    sources: [],
    ...over,
  };
}

const snapshot = (slots: readonly (readonly ExportSnapshotItem[])[]): ExportSnapshot => ({
  album: { id: "album-1", name: "测试册", revision: 3, published_at: "2026-11-29T00:00:00.000Z" },
  slots: slots.map((items, i) => ({
    slot_id: `s${i}`,
    name: `册位${i + 1}`,
    cells: items.map((item, j) => ({ cell_id: `c${i}-${j}`, item })),
  })),
  sources: {},
});

const good = () => [
  [levelItem("a", "p1", 1, 7)],
  [levelItem("b", "p2", 2, 10)],
  [levelItem("c", "p3", 3, 12)],
  [levelItem("d", "c1", 4, 14)],
];

test("the exporter declares the curve it checks against", () => {
  expect(levelsExporter.format).toBe("bead-bus.levels");
  expect(levelsExporter.curves?.[0]?.product).toBe("level");
});

test("a clean album exports a manifest, one file per level in album order, and the vectors", () => {
  const output = levelsExporter.export(snapshot(good()));
  if (!("files" in output)) throw new Error(`files expected: ${JSON.stringify(output)}`);
  expect(exportFileProblems(output.files)).toEqual([]);
  expect(output.files.map((f) => f.name)).toEqual([
    "manifest.json",
    "level-0001.json",
    "level-0002.json",
    "level-0003.json",
    "level-0004.json",
    "conformance.json",
  ]);
  const text = (name: string) => new TextDecoder().decode(output.files.find((f) => f.name === name)?.bytes);
  const manifest = JSON.parse(text("manifest.json"));
  expect(manifest).toMatchObject({
    format: "bead-bus-test-delivery@0",
    album: { id: "album-1", name: "测试册", revision: 3 },
  });
  expect(manifest.levels.map((l: { curve_key: string }) => l.curve_key)).toEqual(["p1", "p2", "p3", "c1"]);
  expect(manifest.levels[0].sha256).toBe(sha(output.files[1]?.bytes ?? new Uint8Array()));
  expect(text("conformance.json")).toBe(JSON.stringify(buildVectors()));
  for (const file of output.files) expect(file.media_type).toBe("application/json");
});

test("one publication always exports the same bytes", () => {
  const a = levelsExporter.export(snapshot(good()));
  const b = levelsExporter.export(snapshot(good()));
  expect(JSON.stringify(a, (_k, v) => (v instanceof Uint8Array ? [...v] : v))).toBe(
    JSON.stringify(b, (_k, v) => (v instanceof Uint8Array ? [...v] : v)),
  );
});

test("a refusal lists every problem, each located to its slot and cell", () => {
  // Level positions (cells that are not levels take none): garbage 1st (p1), unsolvable 2nd (p2), lying 3rd (p3),
  // wrongRow 4th (c1), repeat 5th (c2).
  const notALevel: ExportSnapshotItem = { ...levelItem("x", "p1", 1, 7), product: "artwork", title: "画" };
  const garbage = levelItem("g", "p1", 2, 7, { content: new TextEncoder().encode("{}") });
  const unsolvable = levelItem("u", "p2", 3, 10, {}, (l) => ({ ...l, witness: l.witness.slice(1) }));
  const lying = levelItem("l", "c1", 4, 14, { attributes: { ...levelItem("l", "c1", 4, 14).attributes, cars: 1 } });
  const wrongRow = levelItem("w", "c1", 5, 14);
  const repeat = levelItem("r", "c1", 4, 14);
  const output = levelsExporter.export(snapshot([[notALevel], [garbage], [unsolvable], [lying], [wrongRow, repeat]]));
  if (!("problems" in output)) throw new Error("problems expected");
  expect(output.problems.map((p) => [p.slot_index, p.cell_id, p.code])).toEqual([
    [0, "c0-0", "NOT_A_LEVEL"],
    [1, "c1-0", "LEVEL_INVALID"],
    [2, "c2-0", "LEVEL_INVALID"],
    [3, "c3-0", "LEVEL_ATTRIBUTES_MISMATCH"],
    [3, "c3-0", "LEVEL_WRONG_ROW"],
    [4, "c4-1", "LEVEL_WRONG_ROW"],
    [4, "c4-1", "LEVEL_DUPLICATE"],
  ]);
  expect(output.problems[0]?.message).toBe("第 1 册位「册位1」放的是「画」，不是关卡");
  expect(output.problems[1]?.message).toContain("第 1 关「关卡 g」不是有效关卡");
  expect(output.problems[2]?.message).toContain("获胜见证无效");
  expect(output.problems[4]?.message).toBe("第 4 册位「册位4」的第 3 关「关卡 l」是为曲线行 c1 做的，这里要的是 p3");
  expect(output.problems[6]?.message).toContain("与第 3 关内容相同");
});

test("duplicates, out-of-range levels and an empty album are refused too", () => {
  const a = levelItem("a", "p1", 1, 7);
  // The same bytes again, claiming row p2: p2 wants sides 8–12, the 7-side level misses width and height.
  const twin: ExportSnapshotItem = { ...a, item_id: "twin", attributes: { ...a.attributes, curve_key: "p2" } };
  const duplicate = levelsExporter.export(snapshot([[a], [twin]]));
  if (!("problems" in duplicate)) throw new Error("problems expected");
  expect(duplicate.problems.map((p) => p.code)).toEqual(["LEVEL_OUT_OF_RANGE", "LEVEL_DUPLICATE"]);
  expect(duplicate.problems[0]?.message).toContain("width、height");
  expect(levelsExporter.export(snapshot([]))).toEqual({
    problems: [{ code: "ALBUM_EMPTY", message: "册里没有任何关卡" }],
  });
});

test("cells that are not levels do not take a curve row", () => {
  const other: ExportSnapshotItem = { ...levelItem("x", "p1", 1, 7), product: "artwork", title: "画" };
  const output = levelsExporter.export(snapshot([[other], [levelItem("a", "p1", 1, 7)]]));
  if (!("problems" in output)) throw new Error("problems expected");
  expect(output.problems.map((p) => p.code)).toEqual(["NOT_A_LEVEL"]);
});
