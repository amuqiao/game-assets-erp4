// A small exporter that refuses (ADR-0030, agent 裁决 M3): every cell must hold a pinned note. It checks every cell
// before answering, so a refusal lists every problem at once, each located to its slot and cell; an album that passes
// becomes one text file listing the notes in album order.
import type { ExportOutput, ExportProblem, ExportSnapshot } from "@erp4/sdk";

export const PINNED_NOTES_FORMAT = "example.pinned";

export function exportPinnedNotes(snapshot: ExportSnapshot): ExportOutput {
  const problems: ExportProblem[] = [];
  snapshot.slots.forEach((slot, slotIndex) => {
    for (const cell of slot.cells) {
      const where = `第 ${slotIndex + 1} 册位「${slot.name}」`;
      if (cell.item.product !== "note")
        problems.push({
          slot_index: slotIndex,
          cell_id: cell.cell_id,
          code: "NOT_A_NOTE",
          message: `${where}放的是「${cell.item.title}」，不是便签`,
        });
      else if (cell.item.attributes.pinned !== true)
        problems.push({
          slot_index: slotIndex,
          cell_id: cell.cell_id,
          code: "NOTE_NOT_PINNED",
          message: `${where}的便签「${cell.item.title}」没有置顶`,
        });
    }
  });
  if (problems.length > 0) return { problems };
  const lines = [
    `# ${snapshot.album.name}（修订号 ${snapshot.album.revision}）`,
    ...snapshot.slots.flatMap((slot) => [`## ${slot.name}`, ...slot.cells.map((cell) => `- ${cell.item.title}`)]),
  ];
  return {
    files: [{ name: "notes.txt", media_type: "text/plain", bytes: new TextEncoder().encode(`${lines.join("\n")}\n`) }],
  };
}
