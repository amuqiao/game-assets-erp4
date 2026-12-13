// The example's refusing exporter (ADR-0030): every problem listed at once and located to its slot and cell; a passing
// album becomes one text file that follows the export file convention.
import { type ExportSnapshot, type ExportSnapshotItem, exportFileProblems } from "@erp4/sdk";
import { expect, test } from "vitest";
import { exampleGame, pinnedNotesExporter } from "../../module.ts";

const item = (id: string, product: string, title: string, pinned?: boolean): ExportSnapshotItem => ({
  item_id: id,
  product,
  title,
  attributes: { title, lines: 3, mood: "CALM", ...(pinned === undefined ? {} : { pinned }) },
  grade: "UNGRADED",
  recommended: false,
  content: new Uint8Array([1]),
  media_type: "text/plain",
  sha256: "00",
  media: { sample_frames: null },
  sources: [],
});

/** The delivery fields of a slot (ADR-0042 §9) these tests do not use. */
const plain = { target: "t", part: null, variant: 1, spec: null, state: "ACTIVE", title: null } as const;

const snapshot = (slots: ExportSnapshot["slots"]): ExportSnapshot => ({
  album: {
    id: "a1",
    game_id: "example",
    name: "周报",
    revision: 4,
    published_at: "2026-11-29T00:00:00.000Z",
    exporter: "zip",
    format: "zip",
    manifest: null,
  },
  slots,
  sources: {},
});

test("the exporter is declared by the game", () => {
  expect(exampleGame.exporters).toEqual([pinnedNotesExporter]);
});

test("a refusal lists every problem, each located to its slot and cell", () => {
  const output = pinnedNotesExporter.export(
    snapshot([
      { slot_id: "s1", name: "周一", ...plain, cells: [{ cell_id: "c1", item: item("n1", "note", "晨会", true) }] },
      {
        slot_id: "s2",
        ...plain,
        name: "周二",
        cells: [
          { cell_id: "c2", item: item("n2", "note", "复盘") },
          { cell_id: "c3", item: item("k1", "collection", "合集") },
          { cell_id: "c4", item: item("n3", "note", "计划", false) },
        ],
      },
    ]),
  );
  expect(output).toEqual({
    problems: [
      { slot_index: 1, cell_id: "c2", code: "NOTE_NOT_PINNED", message: "第 2 册位「周二」的便签「复盘」没有置顶" },
      { slot_index: 1, cell_id: "c3", code: "NOT_A_NOTE", message: "第 2 册位「周二」放的是「合集」，不是便签" },
      { slot_index: 1, cell_id: "c4", code: "NOTE_NOT_PINNED", message: "第 2 册位「周二」的便签「计划」没有置顶" },
    ],
  });
});

test("an album of pinned notes becomes notes.txt in album order", () => {
  const output = pinnedNotesExporter.export(
    snapshot([
      { slot_id: "s1", name: "周一", ...plain, cells: [{ cell_id: "c1", item: item("n1", "note", "晨会", true) }] },
      { slot_id: "s2", name: "周二", ...plain, cells: [{ cell_id: "c2", item: item("n2", "note", "复盘", true) }] },
    ]),
  );
  if (!("files" in output)) throw new Error("files expected");
  expect(exportFileProblems(output.files)).toEqual([]);
  expect(output.files.map((f) => [f.name, f.media_type, new TextDecoder().decode(f.bytes)])).toEqual([
    ["notes.txt", "text/plain", "# 周报（修订号 4）\n## 周一\n- 晨会\n## 周二\n- 复盘\n"],
  ]);
});
