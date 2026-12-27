// 客户端关卡册固定交付清单、正文与合同，使用程序构造的尺寸样本校验可解性和确定性。
import { createHash } from "node:crypto";
import type { ExportFile, ExportSnapshot, ExportSnapshotItem } from "@erp4/sdk";
import { exportFileProblems } from "@erp4/sdk";
import { beforeAll, describe, expect, test, vi } from "vitest";
import {
  artSizeByKey,
  artworkAttributes,
  artworkPng,
  exportPack,
  LEVEL_FACT_NAMES,
  levelFile,
  ManifestSchema,
  PNG_MEDIA_TYPE,
  PublishedLevelFile,
  RECEIVER_DIGEST,
} from "../../src/server/index.ts";
import {
  type Level,
  levelFacts,
  PALETTE,
  RULES_VERSION,
  readLevel,
  readPublishedLevel,
  type SizeKey,
} from "../../src/shared/index.ts";
import { makeLevel } from "./support/built-level.ts";
import { presetGrid } from "./support/presets.ts";

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const decoder = new TextDecoder();
const json = (bytes: Uint8Array) => JSON.parse(decoder.decode(bytes));

function snapshotItem(
  id: string,
  product: string,
  title: string,
  produced: { attributes: ExportSnapshotItem["attributes"]; content: { bytes: Uint8Array; media_type: string } },
  artwork?: string,
): ExportSnapshotItem {
  return {
    item_id: id,
    product,
    title,
    attributes: produced.attributes,
    grade: "UNGRADED",
    recommended: false,
    content: produced.content.bytes,
    media_type: produced.content.media_type,
    sha256: sha(produced.content.bytes),
    media: { sample_frames: null },
    sources: artwork === undefined ? [] : [{ role: "artwork", position: null, item_id: artwork }],
  };
}

const artworkItems = new Map<SizeKey, ExportSnapshotItem>();
let l17: ExportSnapshotItem;
let l24: ExportSnapshotItem;
/** 24×28 夹具（7 色）合并到 5 色后出的关：内嵌画作 ≠ 原件，导出按 N 现算合并后比对。 */
let l24merged: ExportSnapshotItem;

function levelItem(id: string, title: string, lv: Level, size: SizeKey): ExportSnapshotItem {
  const facts = levelFacts(lv);
  const attributes = {
    title,
    usage: "production",
    ...Object.fromEntries(LEVEL_FACT_NAMES.map((name) => [name, facts[name]])),
    mechanisms: [...facts.mechanisms],
    // 出关的机制密度与 teach_ok（R51）：这里的关都不是教学规格出的。
    difficulty_model: "l2",
    difficulty_model_version: 1,
    mech_level: facts.mech_total === 0 ? "none" : "custom",
    teach_ok: false,
  } as ExportSnapshotItem["attributes"];
  return snapshotItem(id, "level", title, { attributes, content: levelFile(lv) }, `art-${size}`);
}

beforeAll(() => {
  for (const [size, title] of [
    ["s17x18", "猫"],
    ["s24x28", "谷仓"],
  ] as const) {
    const source = presetGrid(size);
    const grid = { width: source.width, height: source.height, rows: [...source.rows] };
    artworkItems.set(
      size,
      snapshotItem(`art-${size}`, "artwork", title, {
        attributes: artworkAttributes(
          { title, size: artSizeByKey(size), source_kind: "generated", usage: "production" },
          grid,
          1,
        ),
        content: { bytes: artworkPng(grid), media_type: PNG_MEDIA_TYPE },
      }),
    );
  }
  l17 = levelItem("level-17", "猫·easy·#0", makeLevel("s17x18"), "s17x18");
  l24 = levelItem("level-24", "谷仓·easy·#0", makeLevel("s24x28"), "s24x28");
  l24merged = levelItem("level-24m", "谷仓·easy·#1", makeLevel("s24x28", 5), "s24x28");
});

function album(items: readonly ExportSnapshotItem[]): ExportSnapshot {
  const sources: Record<string, ExportSnapshotItem> = {};
  for (const a of artworkItems.values()) sources[a.item_id] = a;
  return {
    album: {
      id: "album-1",
      game_id: "pixel-bus",
      name: "第一册",
      revision: 2,
      published_at: "2026-11-30T00:00:00Z",
      exporter: "pixel-bus.client",
      format: "pixel-bus.client",
      manifest: null,
    },
    slots: items.map((item, i) => ({
      slot_id: `slot-${i}`,
      name: `第 ${i + 1} 位`,
      target: `第 ${i + 1} 位`,
      part: null,
      variant: 1,
      spec: null,
      state: "ACTIVE" as const,
      title: null,
      cells: [{ cell_id: `cell-${i}`, item }],
    })),
    sources,
  };
}

const filesOf = (snapshot: ExportSnapshot): readonly ExportFile[] => {
  const out = exportPack(snapshot);
  if (!("files" in out)) throw new Error(`refused: ${JSON.stringify(out.problems)}`);
  return out.files;
};
const fileNamed = (files: readonly ExportFile[], name: string) => {
  const file = files.find((f) => f.name === name);
  if (file === undefined) throw new Error(`no file ${name}`);
  return json(file.bytes);
};
const HEX = PALETTE.map((p) => p.hex);

/** 带一辆神秘车的关：在基础关上找一辆让读取器仍接受（见证照样赢）的车改成神秘车。 */
function mysteryLevel(): Level {
  const plain = makeLevel("s24x28");
  for (let k = 0; k < plain.columns.length; k++)
    for (let i = 2; i < (plain.columns[k]?.length ?? 0); i++) {
      const columns = plain.columns.map((column, c) =>
        column.map((car, j) => (c === k && j === i ? { ...car, mystery: true as const } : car)),
      );
      const read = readLevel(json(levelFile({ ...plain, columns }).bytes), HEX);
      if (read.ok) return read.level;
    }
  throw new Error("no mystery placement keeps the witness");
}

describe("the client pack", () => {
  test("manifest, one published file per level and the schemas; no witness anywhere", () => {
    const files = filesOf(album([l17, l24merged]));
    expect(files.map((f) => f.name)).toEqual([
      "manifest.json",
      "level-0001.json",
      "level-0002.json",
      "manifest.schema.json",
      "level.schema.json",
    ]);
    expect(exportFileProblems(files)).toEqual([]);
    for (const f of files) expect(decoder.decode(f.bytes)).not.toContain("witness");
    const manifest = fileNamed(files, "manifest.json");
    expect(ManifestSchema.safeParse(manifest).success).toBe(true);
    expect(manifest).toMatchObject({
      format: "pixel-bus-pack@4",
      rules_version: RULES_VERSION,
      receiver_digest: RECEIVER_DIGEST,
      album: { id: "album-1", name: "第一册", revision: 2 },
    });
    // 清单只包含游戏读取关卡所需的合同字段。
    expect(Object.keys(manifest.levels[0])).toEqual([
      "index",
      "file",
      "fingerprint",
      "size",
      "mechanisms",
      "colors",
      "cars",
    ]);
    expect(manifest.levels.map((l: { file: string }) => l.file)).toEqual(["level-0001.json", "level-0002.json"]);
    expect(manifest.levels[1]).toMatchObject({ index: 2, size: "s24x28", mechanisms: [], colors: 5 });
  });

  test("each published file is read by the shared strict reader and matches the level", () => {
    const lv = makeLevel("s24x28", 5);
    const files = filesOf(album([l17, l24merged]));
    const value = fileNamed(files, "level-0002.json");
    expect(PublishedLevelFile.safeParse(value).success).toBe(true);
    const read = readPublishedLevel(value, HEX);
    if (!read.ok) throw new Error(JSON.stringify(read.problems));
    expect(read.level).toEqual({ id: 2, artwork: lv.artwork, columns: lv.columns, levelSeed: lv.levelSeed });
    // 发布文件带上见证就不是发布关卡。
    expect(readPublishedLevel({ ...value, witness: lv.witness }, HEX).ok).toBe(false);
  });

  test("a level with mechanisms is exported with its mechanism fields", () => {
    const lv = mysteryLevel();
    const item = levelItem("level-m", "谷仓·regular·#0", lv, "s24x28");
    const files = filesOf(album([item]));
    const value = fileNamed(files, "level-0001.json");
    expect(JSON.stringify(value.columns)).toContain('"mystery":true');
    expect(fileNamed(files, "manifest.json").levels[0].mechanisms).toEqual(["mystery"]);
    expect(readPublishedLevel(value, HEX).ok).toBe(true);
  });

  test("the same snapshot exports the same bytes; the fingerprint ignores the album position", () => {
    const a = filesOf(album([l17, l24]));
    const b = filesOf(album([l17, l24]));
    expect(a.map((f) => [f.name, sha(f.bytes)])).toEqual(b.map((f) => [f.name, sha(f.bytes)]));
    const moved = fileNamed(filesOf(album([l24, l17])), "manifest.json").levels;
    const first = fileNamed(a, "manifest.json").levels;
    expect(moved[1].fingerprint).toBe(first[0].fingerprint);
  });
});

describe("a refused album lists every problem located to its cell", () => {
  test("a cell that is not a level and a level whose witness does not win, all at once", () => {
    const broken = json(l24.content);
    broken.witness = broken.witness.slice(1);
    const brokenBytes = new TextEncoder().encode(JSON.stringify(broken));
    const items: ExportSnapshotItem[] = [
      artworkItems.get("s17x18") as ExportSnapshotItem,
      l17,
      { ...l24, content: brokenBytes, sha256: sha(brokenBytes) },
      { ...l17, content: new Uint8Array([0xff]), sha256: "x" },
      { ...l17, attributes: { ...l17.attributes, usage: "benchmark" } },
    ];
    const out = exportPack(album(items));
    if (!("problems" in out)) throw new Error("expected problems");
    expect(out.problems.map((p) => [p.slot_index, p.cell_id, p.code])).toEqual([
      [0, "cell-0", "PIXEL_BUS_EXPORT_NOT_LEVEL"],
      [2, "cell-2", "PIXEL_BUS_EXPORT_LEVEL_INVALID"],
      [3, "cell-3", "PIXEL_BUS_EXPORT_LEVEL_INVALID"],
      [4, "cell-4", "PIXEL_BUS_EXPORT_NOT_PRODUCTION"],
    ]);
    expect(out.problems[1]?.message).toContain("第 2 关「谷仓·easy·#0」：witness：");
  });

  test("export preserves the album order and multiplicity", () => {
    const entries = fileNamed(filesOf(album([l24, l17, l24])), "manifest.json").levels;
    expect(entries.map((e: { size: string }) => e.size)).toEqual(["s24x28", "s17x18", "s24x28"]);
    expect(entries[0].fingerprint).toBe(entries[2].fingerprint);
  });
});

test("an unmeasured level exports through the release declaration", async () => {
  const { levelExporter } = await import("../../src/server/export/declarations.ts");
  const output = levelExporter.export(album([l17]));
  if (!("files" in output)) throw new Error(JSON.stringify(output.problems));
  const manifest = ManifestSchema.parse(fileNamed(output.files, "manifest.json"));
  expect(manifest.levels).toHaveLength(1);
  expect(manifest.levels[0]).toEqual({
    index: 1,
    file: "level-0001.json",
    fingerprint: expect.stringMatching(/^[a-f0-9]{16}$/),
    size: "s17x18",
    mechanisms: [],
    colors: l17.attributes.colors,
    cars: l17.attributes.cars,
  });
});

test("the release binds the receiver and rejects a registered grid outside its declaration", async () => {
  const path = "../../src/server/export/level-receiver.json";
  const { default: target } = await import("../../src/server/export/level-receiver.json");
  const { levelExporter } = await import("../../src/server/export/declarations.ts");
  expect(levelExporter.release).toEqual({ version: RECEIVER_DIGEST, formats: ["pixel-bus.client"] });
  vi.resetModules();
  vi.doMock(path, () => ({ default: { ...target, sizes: [[24, 28]] } }));
  try {
    const narrowed = await import("../../src/server/export/declarations.ts");
    expect(narrowed.levelExporter.release?.version).not.toBe(RECEIVER_DIGEST);
    expect(narrowed.levelExporter.export(album([l24, l17]))).toMatchObject({
      problems: [{ cell_id: "cell-1", slot_index: 1, message: expect.stringContaining("17×18") }],
    });
  } finally {
    vi.doUnmock(path);
    vi.resetModules();
  }
});
