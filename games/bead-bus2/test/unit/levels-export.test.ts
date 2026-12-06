// 导出器 `bead-bus2.levels`（B2-0013、B2-0011 §3）：通过时输出清单、逐关发布文件（不带见证）与规则核对向量（沿见证
// 回放，tap 序列即见证），文件名合约定，两次导出字节相同；不通过时各类问题一次列全并定位到格。关卡件用共享核心直接造：
// 预设尺寸夹具按 Smax 拆车、`peel_round_robin` 构造基础关（见证必赢），属性取原件推出的 ★ 项。导出 `@2`（十项校验）属
// P3；本文件验证 P1 的最小适配：★ 属性核对、内嵌画作 = 来源画作现算合并到 N（R28）、曲线按档位 + 尺寸 / 机制区间。
import { createHash } from "node:crypto";
import type { ExportFile, ExportSnapshot, ExportSnapshotItem } from "@erp4/sdk";
import { exportFileProblems } from "@erp4/sdk";
import { beforeAll, describe, expect, test } from "vitest";
import { levelsExporter } from "../../module.ts";
import {
  artSizeByKey,
  artworkAttributes,
  artworkGridOf,
  artworkPng,
  LEVEL_FACT_NAMES,
  levelFile,
  mergeToN,
  PNG_MEDIA_TYPE,
} from "../../src/server/index.ts";
import { LAYOUTS } from "../../src/server/registries.ts";
import {
  beadCounts,
  buildBase,
  deriveFleet,
  type Level,
  levelFacts,
  PALETTE,
  readLevel,
  Session,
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
      layout: LAYOUTS.get("peel_round_robin"),
      grid,
      fleet,
      columns: preset.columns,
      candidate: STREAMS.candidate(3n, i),
      start: 0,
    });
    if (!built.ok) continue;
    const read = readLevel(
      {
        format: "bead-bus2-level@2",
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
    album: { id: "album-1", name: "第一册", revision: 2, published_at: "2026-11-30T00:00:00Z" },
    slots: items.map((item, i) => ({
      slot_id: `slot-${i}`,
      name: `第 ${i + 1} 位`,
      cells: [{ cell_id: `cell-${i}`, item }],
    })),
    sources,
  };
}

const filesOf = (snapshot: ExportSnapshot): readonly ExportFile[] => {
  const out = levelsExporter.export(snapshot);
  if (!("files" in out)) throw new Error(`refused: ${JSON.stringify(out.problems)}`);
  return out.files;
};

describe("a valid album", () => {
  test("manifest, published files without the witness and rule vectors along it; names follow the convention", () => {
    // 曲线第 1、2 行：入门 17×18、入门 24×28，都不带机制。第 2 关的内嵌画作是原件合并到 5 色的结果。
    expect(l24merged.attributes.colors).toBe(5);
    expect(artworkItems.get("s24x28")?.attributes.colors).toBe(7);
    const snapshot = album([l17, l24merged]);
    const files = filesOf(snapshot);
    expect(files.map((f) => f.name)).toEqual([
      "manifest.json",
      "level-0001.json",
      "rules-0001.json",
      "level-0002.json",
      "rules-0002.json",
    ]);
    expect(exportFileProblems(files)).toEqual([]);
    const byName = Object.fromEntries(files.map((f) => [f.name, f.bytes]));
    const manifest = json(byName["manifest.json"] as Uint8Array);
    expect(manifest.format).toBe("bead-bus2-manifest@1");
    expect(manifest.album).toEqual({
      id: "album-1",
      name: "第一册",
      revision: 2,
      published_at: "2026-11-30T00:00:00Z",
    });
    expect(manifest.levels[1]).toEqual({
      index: 2,
      file: "level-0002.json",
      rules: "rules-0002.json",
      item: `level:${l24merged.sha256.slice(0, 16)}`,
      artwork: `artwork:${artworkItems.get("s24x28")?.sha256.slice(0, 16)}`,
      tier: "intro",
      size: "s24x28",
      fingerprint: sha(byName["level-0002.json"] as Uint8Array).slice(0, 16),
    });
    expect(manifest.levels[0]).toMatchObject({ index: 1, size: "s17x18", tier: "intro" });

    const original = json(l24merged.content);
    const published = json(byName["level-0002.json"] as Uint8Array);
    expect(Object.keys(published)).toEqual(["format", "id", "artwork", "columns", "level_seed"]);
    expect(published).toEqual({
      format: "bead-bus2-published-level@1",
      id: 2,
      artwork: original.artwork,
      columns: original.columns,
      level_seed: original.level_seed,
    });

    const vector = json(byName["rules-0002.json"] as Uint8Array);
    expect(vector).toMatchObject({ format: "bead-bus2-rule-vector@1", id: 2, witness: original.witness });
    expect(vector.rules).toEqual({ docks: 5, release: "IMMEDIATE" });
    expect(vector.steps.map((s: { tap: number }) => s.tap)).toEqual(original.witness);
    expect(vector.steps.at(-1).win).toBe(true);
    expect(vector.steps.slice(0, -1).every((s: { win: boolean }) => !s.win)).toBe(true);
    // An independent replay through the session reproduces every recorded step.
    const session = new Session({
      artwork: original.artwork,
      columns: original.columns,
      levelSeed: original.level_seed,
    });
    session.settleAll();
    for (const step of vector.steps) {
      expect(session.dispatchableColumns()).toEqual(step.dispatchable);
      expect(step.dispatchable).toContain(step.tap);
      const before = session.locks.length;
      expect(session.tapCar(session.frontCar(step.tap) as string)).toBe("dispatched");
      session.settleAll();
      expect(session.locks.slice(before).map((l) => `${l.carId}@${l.r},${l.c}`)).toEqual(step.locks);
      expect([session.dispatched, [...session.waitingCars()]]).toEqual([step.dispatched, step.waiting]);
    }
    expect(vector.steps[0].front[0][0]).toEqual({ id: "0-0", ...original.columns[0][0] });
  });

  test("the same snapshot exports the same bytes", () => {
    const snapshot = album([l17, l24merged]);
    const a = filesOf(snapshot);
    const b = filesOf(structuredClone(snapshot));
    expect(b.map((f) => [f.name, Buffer.from(f.bytes).toString("hex")])).toEqual(
      a.map((f) => [f.name, Buffer.from(f.bytes).toString("hex")]),
    );
  });
});

describe("a refused album lists every problem located to its cell", () => {
  test("not a level, invalid content, attributes, curve, artwork, duplicate and rhythm, all at once", () => {
    const broken = json(l24.content);
    broken.witness = broken.witness.slice(1);
    const brokenBytes = new TextEncoder().encode(JSON.stringify(broken));
    const beads = Number(l17.attributes.beads);
    const items: ExportSnapshotItem[] = [
      artworkItems.get("s17x18") as ExportSnapshotItem, // cell 0: not a level
      { ...l17, attributes: { ...l17.attributes, beads: beads + 1 } }, // 1: level 1 (r1)
      { ...l24, content: brokenBytes, sha256: sha(brokenBytes) }, // 2: level 2 (r2)
      { ...l24, sources: [{ role: "artwork", position: null, item_id: "art-s17x18" }] }, // 3: level 3 (r3 teach)
      l17, // 4: level 4 (r4 casual 30×32) holding an intro 17×18; same level as level 1
      { ...l24, grade: "challenge" }, // 5: level 5 (r5), first challenge too early; same as level 3
      { ...l24, grade: "challenge", item_id: "level-24-again" }, // 6: level 6 (r6 teach pair), after a challenge
    ];
    const out = levelsExporter.export(album(items));
    if (!("problems" in out)) throw new Error("expected problems");
    expect(out.problems.map((p) => [p.cell_id, p.code])).toEqual([
      ["cell-0", "BEAD_BUS2_EXPORT_NOT_LEVEL"],
      ["cell-1", "BEAD_BUS2_EXPORT_ATTRIBUTES_MISMATCH"],
      ["cell-2", "BEAD_BUS2_EXPORT_LEVEL_INVALID"],
      ["cell-3", "BEAD_BUS2_EXPORT_CURVE_MISMATCH"],
      ["cell-3", "BEAD_BUS2_EXPORT_ARTWORK_MISMATCH"],
      ["cell-4", "BEAD_BUS2_EXPORT_CURVE_MISMATCH"],
      ["cell-4", "BEAD_BUS2_EXPORT_DUPLICATE"],
      ["cell-5", "BEAD_BUS2_EXPORT_CURVE_MISMATCH"],
      ["cell-5", "BEAD_BUS2_EXPORT_DUPLICATE"],
      ["cell-5", "BEAD_BUS2_EXPORT_RHYTHM"],
      ["cell-6", "BEAD_BUS2_EXPORT_CURVE_MISMATCH"],
      ["cell-6", "BEAD_BUS2_EXPORT_DUPLICATE"],
      ["cell-6", "BEAD_BUS2_EXPORT_RHYTHM"],
    ]);
    expect(out.problems.every((p) => p.slot_index === Number(p.cell_id?.slice(5)))).toBe(true);
    const off24 = "width 为 24，要 30–30；height 为 28，要 32–32";
    expect(out.problems.map((p) => p.message)).toEqual([
      "「猫」是 artwork，不是关卡",
      `第 1 关「猫·easy·#0」：属性 beads 为 ${beads + 1}，原件实际为 ${beads}`,
      `第 2 关「谷仓·easy·#0」：witness：见证有 ${broken.witness.length} 步，应等于发车组数 ${broken.witness.length + 1}（${broken.witness.length + 1} 辆车、0 对双车）`,
      "第 3 关「谷仓·easy·#0」：不符合曲线第 3 行（r3）：档位为 intro，要 teach；mech_freeze 为 0，要 1–1",
      "第 3 关「谷仓·easy·#0」：内嵌画作与来源画作「猫」不一致",
      "第 4 关「猫·easy·#0」：不符合曲线第 4 行（r4）：档位为 intro，要 casual；width 为 17，要 30–30；height 为 18，要 32–32",
      "第 4 关「猫·easy·#0」与第 1 关是同一关卡",
      `第 5 关「谷仓·easy·#0」：不符合曲线第 5 行（r5）：档位为 challenge，要 casual；${off24}`,
      "第 5 关「谷仓·easy·#0」与第 3 关是同一关卡",
      "第 5 关是首个挑战关，挑战关不能早于第 9 关",
      `第 6 关「谷仓·easy·#0」：不符合曲线第 6 行（r6）：档位为 challenge，要 teach；${off24}；mech_pair 为 0，要 1–1`,
      "第 6 关「谷仓·easy·#0」与第 3 关是同一关卡",
      "第 6 关紧跟在挑战关后面，也是挑战关",
    ]);
  });

  test("the mechanism list is a starred fact too", () => {
    const out = levelsExporter.export(album([{ ...l17, attributes: { ...l17.attributes, mechanisms: ["freeze"] } }]));
    if (!("problems" in out)) throw new Error("expected problems");
    expect(out.problems.map((p) => p.message)).toEqual([
      '第 1 关「猫·easy·#0」：属性 mechanisms 为 ["freeze"]，原件实际为 []',
    ]);
  });

  test("a level with mechanisms is refused until the published file @2 (P3), instead of dropping them", () => {
    const plain = makeLevel("s17x18");
    // A mystery car changes nothing in settlement, so the witness still wins.
    const columns = plain.columns.map((column, k) =>
      column.map((car, i) => (k === 0 && i === 2 ? { ...car, mystery: true as const } : car)),
    );
    const item = levelItem("level-m", "猫·regular·#0", { ...plain, columns }, "s17x18", "intro");
    const out = levelsExporter.export(album([item]));
    if (!("problems" in out)) throw new Error("expected problems");
    expect(out.problems.map((p) => [p.code, p.message])).toEqual([
      [
        "BEAD_BUS2_EXPORT_LEVEL_INVALID",
        "第 1 关「猫·regular·#0」：带 1 个机制，发布文件 @1 不含机制字段，带机制的关要等导出 @2（P3）",
      ],
    ]);
  });
});
