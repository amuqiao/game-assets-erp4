// 导出器 `bead-bus2.levels`（B2-0010、B2-0011 §4）：通过时输出清单、逐关发布文件（不带见证）与规则核对向量（沿见证
// 回放，tap 序列即见证），文件名合约定，两次导出字节相同；不通过时七类问题一次列全并定位到格。
// v2 出关编排尚未接回（C 段），关卡件在这里用共享核心直接造：按曲线行的车数把每色平均拆车，用排布策略
// `peel_round_robin` 构造基础关（见证必赢），属性取原件推出的量。导出 `@2`（十项校验）属 P3，本文件只验证 v1 导出器
// 在 `bead-bus2-level@2` 原件上照常工作。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ExportFile, ExportSnapshot, ExportSnapshotItem } from "@erp4/sdk";
import { exportFileProblems } from "@erp4/sdk";
import { beforeAll, describe, expect, test } from "vitest";
import { levelsExporter } from "../../module.ts";
import {
  artSizeByKey,
  artworkAttributes,
  artworkPng,
  LEVEL_FACT_NAMES,
  levelFile,
  PNG_MEDIA_TYPE,
} from "../../src/server/index.ts";
import {
  beadCounts,
  buildBase,
  type CarSpec,
  curveRowByKey,
  type Level,
  levelFacts,
  PALETTE,
  readLevel,
  rowColumns,
  Session,
  STREAMS,
} from "../../src/shared/index.ts";

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const decoder = new TextDecoder();
const json = (bytes: Uint8Array) => JSON.parse(decoder.decode(bytes));
const TIER = { p1: "intro", p2: "intro", p3: "intro", p4: "casual" } as const;
type Row = keyof typeof TIER;

interface Art {
  readonly name: string;
  readonly row: string;
  readonly width: number;
  readonly height: number;
  readonly rows: readonly string[];
}
const ARTS = JSON.parse(
  readFileSync(new URL("../fixtures/artworks/samples.json", import.meta.url), "utf8"),
) as readonly Art[];
const artOf = (row: Row): Art => {
  const art = ARTS.find((a) => a.name === "barn-tractor" && a.row === row);
  if (art === undefined) throw new Error(`no sample artwork barn-tractor/${row}`);
  return art;
};

/** 车数为 `cars` 的车队：每色至少 1 辆，余下的车逐辆给「珠子 ÷ 车数」最大的颜色；色内座位平均分。 */
function fleetOf(rows: readonly string[], cars: number): CarSpec[] {
  const counts = beadCounts(rows);
  const keys = Object.keys(counts).sort();
  const n = new Map(keys.map((k) => [k, 1]));
  for (let given = keys.length; given < cars; given++) {
    const k = [...keys].sort(
      (a, b) => (counts[b] as number) / (n.get(b) as number) - (counts[a] as number) / (n.get(a) as number),
    )[0] as string;
    n.set(k, (n.get(k) as number) + 1);
  }
  return keys.flatMap((color) => {
    const b = counts[color] as number;
    const k = n.get(color) as number;
    const q = Math.floor(b / k);
    return Array.from({ length: k }, (_, j) => ({ color, seats: j < b - q * k ? q + 1 : q }));
  });
}

/** 曲线行 `row` 的一关：车数取行的下限、列数取档位的列数。 */
function makeLevel(art: Art, row: Row): Level {
  const spec = curveRowByKey(row);
  const grid = { width: art.width, height: art.height, rows: art.rows };
  const fleet = fleetOf(art.rows, spec.cars.min);
  for (let i = 0; i < 16; i++) {
    const built = buildBase({
      layout: "peel_round_robin",
      grid,
      fleet,
      columns: rowColumns(spec).min,
      candidate: STREAMS.candidate(3n, i),
      start: 0,
    });
    if (!built.ok) continue;
    const keys = [...new Set(art.rows.join("").replaceAll(".", ""))].sort();
    const read = readLevel(
      {
        format: "bead-bus2-level@2",
        artwork: {
          ...grid,
          palette: Object.fromEntries(keys.map((k) => [k, PALETTE.find((p) => p.key === k)?.hex])),
        },
        columns: built.columns,
        level_seed: "3",
        witness: built.witness,
      },
      PALETTE.map((p) => p.hex),
    );
    if (!read.ok) throw new Error(JSON.stringify(read.problems));
    return read.level;
  }
  throw new Error(`no base level for ${row}`);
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

const artworkItems = new Map<Row, ExportSnapshotItem>();
const levels = new Map<Row, ExportSnapshotItem>();

beforeAll(() => {
  for (const [i, row] of (Object.keys(TIER) as Row[]).entries()) {
    const art = artOf(row);
    const grid = { width: art.width, height: art.height, rows: [...art.rows] };
    const artItem = snapshotItem(
      `art-${row}`,
      "artwork",
      "谷仓",
      {
        attributes: artworkAttributes(
          { title: "谷仓", size: artSizeByKey("s17x18"), source_kind: "generated" },
          grid,
          1,
        ),
        content: { bytes: artworkPng(grid), media_type: PNG_MEDIA_TYPE },
      },
      "",
    );
    artworkItems.set(row, artItem);
    const lv = makeLevel(art, row);
    const facts = levelFacts(lv);
    const attributes = {
      title: `谷仓·第 ${i + 1} 关`,
      curve_key: row,
      ...Object.fromEntries(LEVEL_FACT_NAMES.map((name) => [name, facts[name]])),
    } as ExportSnapshotItem["attributes"];
    levels.set(
      row,
      snapshotItem(
        `level-${row}`,
        "level",
        String(attributes.title),
        { attributes, content: levelFile(lv) },
        TIER[row],
        artItem.item_id,
      ),
    );
  }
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

const level = (row: Row) => levels.get(row) as ExportSnapshotItem;
const filesOf = (snapshot: ExportSnapshot): readonly ExportFile[] => {
  const out = levelsExporter.export(snapshot);
  if (!("files" in out)) throw new Error(`refused: ${JSON.stringify(out.problems)}`);
  return out.files;
};

describe("a valid album", () => {
  test("manifest, published files without the witness and rule vectors along it; names follow the convention", () => {
    const snapshot = album((["p1", "p2", "p3", "p4"] as const).map(level));
    const files = filesOf(snapshot);
    expect(files.map((f) => f.name)).toEqual([
      "manifest.json",
      "level-0001.json",
      "rules-0001.json",
      "level-0002.json",
      "rules-0002.json",
      "level-0003.json",
      "rules-0003.json",
      "level-0004.json",
      "rules-0004.json",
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
    expect(manifest.levels[3]).toEqual({
      index: 4,
      file: "level-0004.json",
      rules: "rules-0004.json",
      item: `level:${level("p4").sha256.slice(0, 16)}`,
      artwork: `artwork:${artworkItems.get("p4")?.sha256.slice(0, 16)}`,
      tier: "casual",
      curve_key: "p4",
      fingerprint: sha(byName["level-0004.json"] as Uint8Array).slice(0, 16),
    });

    const original = json(level("p4").content);
    const published = json(byName["level-0004.json"] as Uint8Array);
    expect(Object.keys(published)).toEqual(["format", "id", "artwork", "columns", "level_seed"]);
    expect(published).toEqual({
      format: "bead-bus2-published-level@1",
      id: 4,
      artwork: original.artwork,
      columns: original.columns,
      level_seed: original.level_seed,
    });

    const vector = json(byName["rules-0004.json"] as Uint8Array);
    expect(vector).toMatchObject({ format: "bead-bus2-rule-vector@1", id: 4, witness: original.witness });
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
    const snapshot = album((["p1", "p2", "p3", "p4"] as const).map(level));
    const a = filesOf(snapshot);
    const b = filesOf(structuredClone(snapshot));
    expect(b.map((f) => [f.name, Buffer.from(f.bytes).toString("hex")])).toEqual(
      a.map((f) => [f.name, Buffer.from(f.bytes).toString("hex")]),
    );
  });
});

describe("a refused album lists every problem located to its cell", () => {
  test("not a level, invalid content, attributes, curve, artwork, duplicate and rhythm, all at once", () => {
    const broken = json(level("p2").content);
    broken.witness = broken.witness.slice(1);
    const brokenBytes = new TextEncoder().encode(JSON.stringify(broken));
    const items: ExportSnapshotItem[] = [
      artworkItems.get("p1") as ExportSnapshotItem, // cell 0: not a level
      { ...level("p1"), attributes: { ...level("p1").attributes, beads: Number(level("p1").attributes.beads) + 1 } }, // 1
      { ...level("p2"), content: brokenBytes, sha256: sha(brokenBytes) }, // 2
      { ...level("p3"), sources: [{ role: "artwork", position: null, item_id: "art-p1" }] }, // 3
      level("p1"), // 4: level 4 = row p4 (casual) holding an intro level; same level as cell 1
      { ...level("p4"), grade: "challenge" }, // 5: level 5, first challenge too early
      { ...level("p4"), grade: "challenge", item_id: "level-p4-again" }, // 6: right after a challenge, same as 5
    ];
    const out = levelsExporter.export(album(items));
    if (!("problems" in out)) throw new Error("expected problems");
    expect(out.problems.map((p) => [p.cell_id, p.code])).toEqual([
      ["cell-0", "BEAD_BUS2_EXPORT_NOT_LEVEL"],
      ["cell-1", "BEAD_BUS2_EXPORT_ATTRIBUTES_MISMATCH"],
      ["cell-2", "BEAD_BUS2_EXPORT_LEVEL_INVALID"],
      ["cell-3", "BEAD_BUS2_EXPORT_ARTWORK_MISMATCH"],
      ["cell-4", "BEAD_BUS2_EXPORT_CURVE_MISMATCH"],
      ["cell-4", "BEAD_BUS2_EXPORT_DUPLICATE"],
      ["cell-5", "BEAD_BUS2_EXPORT_CURVE_MISMATCH"],
      ["cell-5", "BEAD_BUS2_EXPORT_RHYTHM"],
      ["cell-6", "BEAD_BUS2_EXPORT_CURVE_MISMATCH"],
      ["cell-6", "BEAD_BUS2_EXPORT_DUPLICATE"],
      ["cell-6", "BEAD_BUS2_EXPORT_RHYTHM"],
    ]);
    expect(out.problems.every((p, i) => p.slot_index === Number(p.cell_id?.slice(5)) && i >= 0)).toBe(true);
    const messages = out.problems.map((p) => p.message);
    expect(messages).toEqual([
      "「谷仓」是 artwork，不是关卡",
      `第 1 关「谷仓·第 1 关」：属性 beads 为 ${Number(level("p1").attributes.beads) + 1}，原件实际为 ${level("p1").attributes.beads}`,
      `第 2 关「谷仓·第 2 关」：witness：见证有 ${broken.witness.length} 步，应等于发车组数 ${broken.witness.length + 1}（${broken.witness.length + 1} 辆车、0 对双车）`,
      "第 3 关「谷仓·第 3 关」：内嵌画作与来源画作「谷仓」不一致",
      `第 4 关「谷仓·第 1 关」：不符合曲线第 4 行（p4）：档位为 intro，要 casual；cars 为 ${level("p1").attributes.cars}，要 14–18；colors 为 3，要 4–4；columns 为 2，要 3–3`,
      "第 4 关「谷仓·第 1 关」与第 1 关是同一关卡",
      `第 5 关「谷仓·第 4 关」：不符合曲线第 5 行（p5）：档位为 challenge，要 casual${Number(level("p4").attributes.cars) < 16 ? `；cars 为 ${level("p4").attributes.cars}，要 16–20` : ""}`,
      "第 5 关是首个挑战关，挑战关不能早于第 9 关",
      `第 6 关「谷仓·第 4 关」：不符合曲线第 6 行（p6）：档位为 challenge，要 intro${Number(level("p4").attributes.cars) > 16 ? `；cars 为 ${level("p4").attributes.cars}，要 12–16` : ""}；columns 为 3，要 2–2`,
      "第 6 关「谷仓·第 4 关」与第 5 关是同一关卡",
      "第 6 关紧跟在挑战关后面，也是挑战关",
    ]);
  });
});
