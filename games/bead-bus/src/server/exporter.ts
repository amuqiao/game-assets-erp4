// The exporter `bead-bus.levels` (ADR-0026 §5, ADR-0030): checks every level of the album first and refuses with every
// problem, each located to its slot and cell; a clean album becomes a manifest, one JSON file per level and the
// conformance vectors. All bytes come from the snapshot, so one publication always exports the same files.
import {
  curveRowAt,
  type ExportFile,
  type ExportOutput,
  type ExportProblem,
  type ExportSnapshot,
  type ExportSnapshotItem,
  matchesRow,
  rangeMisses,
} from "@erp4/sdk";
import { buildVectors } from "../shared/index.ts";
import { JSON_MEDIA_TYPE } from "./artwork.ts";
import { levelCurve } from "./curve.ts";
import { jsonFile, measuredFacts, readLevel } from "./level-content.ts";

export const LEVELS_FORMAT = "bead-bus.levels";
export const DELIVERY_FORMAT = "bead-bus-test-delivery@0";

const levelFileName = (n: number): string => `level-${String(n).padStart(4, "0")}.json`;

function problemsOf(snapshot: ExportSnapshot): ExportProblem[] {
  const problems: ExportProblem[] = [];
  const seen = new Map<string, number>();
  let levelIndex = 0;
  let cells = 0;
  snapshot.slots.forEach((slot, slotIndex) => {
    for (const cell of slot.cells) {
      cells += 1;
      const where = `第 ${slotIndex + 1} 册位「${slot.name}」`;
      const add = (code: string, message: string) =>
        problems.push({ slot_index: slotIndex, cell_id: cell.cell_id, code, message: `${where}${message}` });
      const item = cell.item;
      if (item.product !== "level") {
        add("NOT_A_LEVEL", `放的是「${item.title}」，不是关卡`);
        continue;
      }
      const at = levelIndex;
      levelIndex += 1;
      const nth = `第 ${at + 1} 关「${item.title}」`;
      const parsed = readLevel(item.content);
      if (!parsed.ok) {
        add("LEVEL_INVALID", `的${nth}不是有效关卡：${parsed.problems.join("；")}`);
        continue;
      }
      const { level, outcome } = parsed;
      const cars = level.columns.flat().length;
      const beads = level.grid.join("").replaceAll(".", "").length;
      const facts = measuredFacts(level, { ticks: outcome.ticks, peakDock: outcome.peakDock, cars, beads });
      const wrong = Object.entries(facts).filter(([name, value]) => item.attributes[name] !== value);
      if (wrong.length > 0)
        add("LEVEL_ATTRIBUTES_MISMATCH", `的${nth}属性与内容不一致：${wrong.map(([name]) => name).join("、")}`);
      const row = curveRowAt(levelCurve, at);
      if (row !== null) {
        if (!matchesRow(row, { grade: item.grade, attributes: item.attributes }))
          add("LEVEL_WRONG_ROW", `的${nth}是为曲线行 ${String(item.attributes.curve_key)} 做的，这里要的是 ${row.key}`);
        else {
          const misses = rangeMisses(row, item.attributes);
          if (misses.length > 0)
            add(
              "LEVEL_OUT_OF_RANGE",
              `的${nth}超出曲线行 ${row.key} 的范围：${misses.map((m) => m.attribute).join("、")}`,
            );
        }
      }
      const earlier = seen.get(item.sha256);
      if (earlier !== undefined) add("LEVEL_DUPLICATE", `的${nth}与第 ${earlier + 1} 关内容相同`);
      else seen.set(item.sha256, at);
    }
  });
  if (cells === 0) problems.push({ code: "ALBUM_EMPTY", message: "册里没有任何关卡" });
  return problems;
}

export function exportLevels(snapshot: ExportSnapshot): ExportOutput {
  const problems = problemsOf(snapshot);
  if (problems.length > 0) return { problems };
  const items: ExportSnapshotItem[] = snapshot.slots.flatMap((slot) => slot.cells.map((cell) => cell.item));
  const levelFiles: ExportFile[] = items.map((item, i) => ({
    name: levelFileName(i + 1),
    bytes: item.content,
    media_type: JSON_MEDIA_TYPE,
  }));
  const manifest = {
    format: DELIVERY_FORMAT,
    album: { id: snapshot.album.id, name: snapshot.album.name, revision: snapshot.album.revision },
    levels: items.map((item, i) => ({
      file: levelFileName(i + 1),
      title: item.title,
      curve_key: item.attributes.curve_key,
      sha256: item.sha256,
    })),
  };
  return {
    files: [
      { name: "manifest.json", ...jsonFile(JSON.stringify(manifest)) },
      ...levelFiles,
      { name: "conformance.json", ...jsonFile(JSON.stringify(buildVectors())) },
    ],
  };
}
