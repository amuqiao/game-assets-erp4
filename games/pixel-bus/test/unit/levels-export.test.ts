// 关卡交付包（B2-0013）：按导出档案打包——关卡文件内容固定（发布关卡 @2，共享读取器能严格读），清单只带档案选的
// 元数据，`port` 另附原件（含见证）与规则核对向量，包里附 schema；两次导出字节相同；只拒收坏关与不可解的关，问题一次
// 列全并定位到格。关卡件用共享核心直接造：预设尺寸夹具按 Smax 拆车、`peel_round_robin` 构造基础关（见证必赢）。
import { createHash } from "node:crypto";
import type { ExportFile, ExportSnapshot, ExportSnapshotItem } from "@erp4/sdk";
import { exportFileProblems } from "@erp4/sdk";
import { beforeAll, describe, expect, test } from "vitest";
import {
  artSizeByKey,
  artworkAttributes,
  artworkGridOf,
  artworkPng,
  EXPORT_PROFILES,
  type ExportProfile,
  exportPack,
  LEVEL_FACT_NAMES,
  levelFile,
  manifestSchema,
  mergeToN,
  PNG_MEDIA_TYPE,
  PublishedLevelFile,
  profileDigest,
  RuleVector,
  readExportProfiles,
} from "../../src/server/index.ts";
import {
  beadCounts,
  buildBase,
  deriveFleet,
  type Level,
  levelFacts,
  PALETTE,
  RULES_VERSION,
  readLevel,
  readPublishedLevel,
  type SizeKey,
  STREAMS,
  sizePreset,
} from "../../src/shared/index.ts";
import { presetGrid } from "./support/presets.ts";

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const decoder = new TextDecoder();
const json = (bytes: Uint8Array) => JSON.parse(decoder.decode(bytes));

/** 预设尺寸夹具的一关（`n` 给出时先合并到 n 色）：按 Smax 拆车，`peel_round_robin` 构造基础关。 */
function makeLevel(size: SizeKey, n?: number): Level {
  const source = presetGrid(size);
  const full = { width: source.width, height: source.height, rows: [...source.rows] };
  const grid = n === undefined ? full : mergeToN(full, n).grid;
  const preset = sizePreset(size);
  const fleet = deriveFleet(beadCounts(grid.rows), preset.seatCap);
  for (let i = 0; i < 16; i++) {
    const built = buildBase({
      grid,
      fleet,
      columns: preset.columns,
      candidate: STREAMS.candidate(3n, i),
      start: 0,
    });
    if (!built.ok) continue;
    const read = readLevel(
      {
        format: "pixel-bus-level@2",
        artwork: artworkGridOf(grid),
        columns: built.columns,
        level_seed: "3",
        witness: built.witness,
      },
      PALETTE.map((p) => p.hex),
    );
    if (!read.ok) throw new Error(JSON.stringify(read.problems));
    return read.level;
  }
  throw new Error(`no base level for ${size}`);
}

function snapshotItem(
  id: string,
  product: string,
  title: string,
  produced: { attributes: ExportSnapshotItem["attributes"]; content: { bytes: Uint8Array; media_type: string } },
  grade: string,
  artwork?: string,
): ExportSnapshotItem {
  return {
    item_id: id,
    product,
    title,
    attributes: produced.attributes,
    grade,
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

function levelItem(id: string, title: string, lv: Level, size: SizeKey, grade: string): ExportSnapshotItem {
  const facts = levelFacts(lv);
  const attributes = {
    title,
    ...Object.fromEntries(LEVEL_FACT_NAMES.map((name) => [name, facts[name]])),
    mechanisms: [...facts.mechanisms],
    // 出关的机制密度与 teach_ok（R51）：这里的关都不是教学规格出的。
    mech_level: facts.mech_total === 0 ? "none" : "custom",
    teach_ok: false,
  } as ExportSnapshotItem["attributes"];
  return snapshotItem(id, "level", title, { attributes, content: levelFile(lv) }, grade, `art-${size}`);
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
      snapshotItem(
        `art-${size}`,
        "artwork",
        title,
        {
          attributes: artworkAttributes({ title, size: artSizeByKey(size), source_kind: "generated" }, grid, 1),
          content: { bytes: artworkPng(grid), media_type: PNG_MEDIA_TYPE },
        },
        "",
      ),
    );
  }
  l17 = levelItem("level-17", "猫·easy·#0", makeLevel("s17x18"), "s17x18", "intro");
  l24 = levelItem("level-24", "谷仓·easy·#0", makeLevel("s24x28"), "s24x28", "intro");
  l24merged = levelItem("level-24m", "谷仓·easy·#1", makeLevel("s24x28", 5), "s24x28", "intro");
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
      exporter: "zip",
      format: "zip",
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

const profileOf = (key: string): ExportProfile => {
  const profile = EXPORT_PROFILES.find((p) => p.key === key);
  if (profile === undefined) throw new Error(`no profile ${key}`);
  return profile;
};
const CLIENT = () => profileOf("client");
const PORT = () => profileOf("port");

const filesOf = (snapshot: ExportSnapshot, profile: ExportProfile): readonly ExportFile[] => {
  const out = exportPack(snapshot, profile);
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
    const files = filesOf(album([l17, l24merged]), CLIENT());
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
    expect(manifestSchema(CLIENT()).safeParse(manifest).success).toBe(true);
    expect(manifest).toMatchObject({
      format: "pixel-bus-pack@2",
      rules_version: RULES_VERSION,
      profile: { key: "client", digest: profileDigest(CLIENT()) },
      album: { id: "album-1", name: "第一册", revision: 2 },
    });
    // 骨架字段 + 档案选的字段，键序按目录。
    expect(Object.keys(manifest.levels[0])).toEqual(["index", "file", "fingerprint", ...CLIENT().manifest]);
    expect(manifest.levels.map((l: { file: string }) => l.file)).toEqual(["level-0001.json", "level-0002.json"]);
    expect(manifest.levels[1]).toMatchObject({ index: 2, size: "s24x28", tier: "intro", mechanisms: [], colors: 5 });
  });

  test("each published file is read by the shared strict reader and matches the level", () => {
    const lv = makeLevel("s24x28", 5);
    const files = filesOf(album([l17, l24merged]), CLIENT());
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
    const item = levelItem("level-m", "谷仓·regular·#0", lv, "s24x28", "intro");
    const files = filesOf(album([item]), CLIENT());
    const value = fileNamed(files, "level-0001.json");
    expect(JSON.stringify(value.columns)).toContain('"mystery":true');
    expect(fileNamed(files, "manifest.json").levels[0].mechanisms).toEqual(["mystery"]);
    expect(readPublishedLevel(value, HEX).ok).toBe(true);
  });

  test("the same snapshot exports the same bytes; the fingerprint ignores the album position", () => {
    const a = filesOf(album([l17, l24]), CLIENT());
    const b = filesOf(album([l17, l24]), CLIENT());
    expect(a.map((f) => [f.name, sha(f.bytes)])).toEqual(b.map((f) => [f.name, sha(f.bytes)]));
    const moved = fileNamed(filesOf(album([l24, l17]), CLIENT()), "manifest.json").levels;
    const first = fileNamed(a, "manifest.json").levels;
    expect(moved[1].fingerprint).toBe(first[0].fingerprint);
  });
});

describe("the port pack", () => {
  test("the two projections of a published album agree on every client field and published byte", () => {
    const snapshot = album([l24merged, l17, l24]);
    const clientFiles = filesOf(snapshot, CLIENT());
    const portFiles = filesOf(snapshot, PORT());
    const client = manifestSchema(CLIENT()).parse(fileNamed(clientFiles, "manifest.json"));
    const port = manifestSchema(PORT()).parse(fileNamed(portFiles, "manifest.json"));
    expect(port.album).toEqual(client.album);
    expect(port.format).toBe(client.format);
    expect(port.rules_version).toBe(client.rules_version);
    expect(port.levels).toHaveLength(client.levels.length);
    for (const [i, entry] of client.levels.entries()) {
      expect(port.levels[i]).toMatchObject(entry);
      const file = clientFiles.find((f) => f.name === entry.file);
      expect(file).toBeDefined();
      expect(portFiles.find((f) => f.name === entry.file)?.bytes).toEqual(file?.bytes);
    }
  });

  test("adds each level with its witness and rule vectors that replay it to a win", () => {
    const lv = mysteryLevel();
    const item = levelItem("level-m", "谷仓·regular·#0", lv, "s24x28", "intro");
    const files = filesOf(album([l17, item]), PORT());
    expect(files.map((f) => f.name)).toEqual([
      "manifest.json",
      "level-0001.json",
      "solution-0001.json",
      "rules-0001.json",
      "level-0002.json",
      "solution-0002.json",
      "rules-0002.json",
      "manifest.schema.json",
      "level.schema.json",
      "rule-vector.schema.json",
    ]);
    const manifest = fileNamed(files, "manifest.json");
    expect(manifestSchema(PORT()).safeParse(manifest).success).toBe(true);
    expect(manifest.levels[1]).toMatchObject({ solution: "solution-0002.json", rules: "rules-0002.json" });
    const solution = readLevel(fileNamed(files, "solution-0002.json"), HEX);
    if (!solution.ok) throw new Error(JSON.stringify(solution.problems));
    expect(solution.level).toEqual(lv);
    const vector = RuleVector.parse(fileNamed(files, "rules-0002.json"));
    expect(vector.steps.map((s) => s.tap)).toEqual(lv.witness);
    expect(vector.steps.at(-1)?.win).toBe(true);
    expect(vector.steps.slice(0, -1).every((s) => !s.win)).toBe(true);
    expect(vector.steps.flatMap((s) => s.events.map((e) => e.kind))).toContain("mystery.revealed");
    // 神秘车在揭晓前以问号出现在可见视图里。
    expect(vector.steps.some((s) => s.front.flat().some((f) => f?.view.kind === "mystery"))).toBe(true);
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
    ];
    const out = exportPack(album(items), CLIENT());
    if (!("problems" in out)) throw new Error("expected problems");
    expect(out.problems.map((p) => [p.slot_index, p.cell_id, p.code])).toEqual([
      [0, "cell-0", "PIXEL_BUS_EXPORT_NOT_LEVEL"],
      [2, "cell-2", "PIXEL_BUS_EXPORT_LEVEL_INVALID"],
      [3, "cell-3", "PIXEL_BUS_EXPORT_LEVEL_INVALID"],
    ]);
    expect(out.problems[1]?.message).toContain("第 2 关「谷仓·easy·#0」：witness：");
  });

  test("album rules are not the exporter's business: grade order and repeats export as they are", () => {
    const out = exportPack(
      album([
        { ...l24, grade: "challenge" },
        { ...l24, grade: "challenge" },
      ]),
      CLIENT(),
    );
    expect("files" in out).toBe(true);
  });
});

describe("export profiles", () => {
  const base = { key: "x", title: "X", description: "x", manifest: ["tier"], solutions: false, rule_vectors: false };
  test("are read strictly: unknown or repeated fields, rule vectors without solutions, repeated keys", () => {
    const bad = [
      { profiles: [{ ...base, manifest: ["title"] }] },
      { profiles: [{ ...base, manifest: ["tier", "tier"] }] },
      { profiles: [{ ...base, rule_vectors: true }] },
      { profiles: [base, base] },
      { profiles: [{ ...base, extra: 1 }] },
      { profiles: [{ ...base, key: "Bad-Key" }] },
    ];
    for (const value of bad) expect(() => readExportProfiles(value)).toThrow(/export profiles are invalid/);
    expect(readExportProfiles({ profiles: [base] })).toEqual([base]);
  });

  test("the manifest follows the catalog order, not the profile's; the digest follows the content", () => {
    const [ab] = readExportProfiles({ profiles: [{ ...base, manifest: ["tier", "size"] }] });
    const [ba] = readExportProfiles({ profiles: [{ ...base, manifest: ["size", "tier"] }] });
    const [more] = readExportProfiles({ profiles: [{ ...base, manifest: ["size", "tier", "colors"] }] });
    if (ab === undefined || ba === undefined || more === undefined) throw new Error("unreachable");
    const files = (p: ExportProfile) => filesOf(album([l17]), p).map((f) => sha(f.bytes));
    expect(files(ab)).toEqual(files(ba));
    expect(profileDigest(ab)).toBe(profileDigest(ba));
    expect(profileDigest(more)).not.toBe(profileDigest(ab));
  });

  test("every shipped profile exports a valid pack", () => {
    for (const profile of EXPORT_PROFILES) {
      const files = filesOf(album([l17, l24]), profile);
      expect(manifestSchema(profile).safeParse(fileNamed(files, "manifest.json")).success).toBe(true);
    }
  });
});
