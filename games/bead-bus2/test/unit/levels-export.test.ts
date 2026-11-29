// 导出器 `bead-bus2.levels`（B2-0010、B2-0011 §4）：通过时输出清单、逐关发布文件（不带见证、带等待上限）与规则核对
// 向量（沿见证回放，tap 序列即见证），文件名合约定，两次导出字节相同；不通过时七类问题一次列全并定位到格。
import { createHash } from "node:crypto";
import type { ExportFile, ExportSnapshot, ExportSnapshotItem, ProducedItem } from "@erp4/sdk";
import { exportFileProblems } from "@erp4/sdk";
import { beforeAll, describe, expect, test } from "vitest";
import { levelsExporter } from "../../module.ts";
import { Session } from "../../src/shared/index.ts";
import { type Art, artOf, artworkInput, runMake } from "./support/make.ts";

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const decoder = new TextDecoder();
const json = (bytes: Uint8Array) => JSON.parse(decoder.decode(bytes));
const TIER = { p1: "intro", p2: "intro", p3: "intro", p4: "casual" } as const;
type Row = keyof typeof TIER;

function snapshotItem(
  id: string,
  product: string,
  title: string,
  produced: Pick<ProducedItem, "attributes"> & { content: { bytes: Uint8Array; media_type: string } },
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

const arts = new Map<Row, Art>((Object.keys(TIER) as Row[]).map((row) => [row, artOf("barn-tractor", row)]));
const artworkItems = new Map<Row, ExportSnapshotItem>();
const levels = new Map<Row, ExportSnapshotItem>();

beforeAll(async () => {
  for (const [i, row] of (Object.keys(TIER) as Row[]).entries()) {
    const input = artworkInput(arts.get(row) as Art, "谷仓");
    const art = snapshotItem(
      `art-${row}`,
      "artwork",
      "谷仓",
      { attributes: input.attributes, content: { bytes: input.content, media_type: input.media_type } },
      "",
    );
    artworkItems.set(row, art);
    const run = await runMake({ position: i + 1, seed: 3, seed_budget: 8 }, input);
    const item = run.output.items[0] as ProducedItem;
    expect(item.attributes.tier_hit).toBe(true);
    levels.set(row, snapshotItem(`level-${row}`, "level", String(item.attributes.title), item, TIER[row], art.item_id));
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
      wait_capacity: 3,
      fingerprint: sha(byName["level-0004.json"] as Uint8Array).slice(0, 16),
    });

    const original = json(level("p4").content);
    const published = json(byName["level-0004.json"] as Uint8Array);
    expect(Object.keys(published)).toEqual(["format", "id", "artwork", "columns", "level_seed", "wait_capacity"]);
    expect(published).toEqual({
      format: "bead-bus2-published-level@1",
      id: 4,
      artwork: original.artwork,
      columns: original.columns,
      level_seed: original.level_seed,
      wait_capacity: 3,
    });

    const vector = json(byName["rules-0004.json"] as Uint8Array);
    expect(vector).toMatchObject({ format: "bead-bus2-rule-vector@1", id: 4, witness: original.witness });
    expect(vector.rules).toEqual({ docks: 5, wait_capacity: 3, release: "IMMEDIATE" });
    expect(vector.steps.map((s: { tap: number }) => s.tap)).toEqual(original.witness);
    expect(vector.steps.at(-1).win).toBe(true);
    expect(vector.steps.slice(0, -1).every((s: { win: boolean }) => !s.win)).toBe(true);
    // An independent replay through the session reproduces every recorded step.
    const session = new Session({
      artwork: original.artwork,
      columns: original.columns,
      levelSeed: original.level_seed,
      waitCapacity: original.wait_capacity,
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
      `第 2 关「谷仓·第 2 关」：witness：见证有 ${broken.witness.length} 步，应等于车数 ${broken.witness.length + 1}`,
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
