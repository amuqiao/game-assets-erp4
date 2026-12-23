import { Alert, Flex, Typography } from "antd";
import type { AlbumCells } from "../../api/queries/albums.ts";

/** 展示产品给出的非阻断审核提醒，序号沿用本次审核快照。 */
export function ReviewNotes({ cells }: { readonly cells: AlbumCells }) {
  const notes = cells.review_album.notes;
  if (notes.length === 0) return null;
  const positions = new Map(cells.cells.map((cell, index) => [cell.id, index + 1]));
  const groups = new Map<string, Set<number>>();
  const affected = new Set<number>();
  for (const note of notes) {
    const position = positions.get(note.cell_id);
    if (position === undefined) throw new Error("Review note references an absent cell");
    const group = groups.get(note.message) ?? new Set<number>();
    group.add(position);
    groups.set(note.message, group);
    affected.add(position);
  }
  return (
    <section aria-label="审核提醒" style={{ marginBlock: 12 }}>
      <Alert
        type="warning"
        showIcon
        title={`有 ${affected.size} 个位置需要留意`}
        description={
          <Flex vertical gap={4}>
            {[...groups].map(([message, indexes]) => (
              <details key={message}>
                <summary style={{ cursor: "pointer" }}>
                  {message} · {indexes.size} 个位置
                </summary>
                <Typography.Paragraph style={{ maxHeight: 160, overflowY: "auto", marginBottom: 0 }}>
                  序号 {[...indexes].sort((a, b) => a - b).join("、")}
                </Typography.Paragraph>
              </details>
            ))}
          </Flex>
        }
      />
    </section>
  );
}
