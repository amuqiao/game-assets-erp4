// What a restored album lost (ADR-0020 §3): the cells emptied because their item is no longer in the library, located as
// 「#<册位序号> <册位名> · 第 N 格」 from the album's head (slot order) and cells (cell order inside a slot).
import { Typography } from "antd";
import { useAlbum, useAlbumCells } from "../../api/queries/albums.ts";
import type { RestoreResult } from "../../api/queries/trash.ts";
import { shortCode } from "../../lib/format.ts";

type ClearedCell = NonNullable<RestoreResult["output"]>["cleared_cells"][number];

export function ClearedCells({
  gameId,
  albumId,
  cleared,
}: {
  readonly gameId: string;
  readonly albumId: string;
  readonly cleared: readonly ClearedCell[];
}) {
  const head = useAlbum(gameId, albumId);
  const cells = useAlbumCells(gameId, albumId);
  const where = (cell: ClearedCell): string => {
    const slots = head.data?.album.slots ?? [];
    const slotAt = slots.findIndex((slot) => slot.id === cell.slot_id);
    const inSlot = (cells.data?.cells ?? []).filter((c) => c.slot_id === cell.slot_id);
    const position = inSlot.findIndex((c) => c.id === cell.cell_id);
    if (slotAt < 0 || position < 0) return `格 ${shortCode(cell.cell_id)}`;
    return `#${slotAt + 1} ${slots[slotAt]?.name ?? ""} · 第 ${position + 1} 格`;
  };
  return (
    <Typography.Text type="warning">
      清空了 {cleared.length} 格（件已不在素材库）：
      {cleared.map((cell) => `${where(cell)}（件 ${shortCode(cell.item_id)}）`).join("、")}
    </Typography.Text>
  );
}
