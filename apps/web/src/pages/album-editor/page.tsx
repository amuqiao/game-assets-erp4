// 册编辑 (ADR-0032 §3 编辑器 template, ADR-0036): the header carries the album's name, its state and its actions; the
// body — the page's one scroll area — holds the slot map (left, sticky), the slot rows (middle, virtualized against the
// body) and the selected cell's panel (right, sticky). The selected cell lives in the URL (`cell`), so rereads (after a
// `412` or a refused cell write) keep it; a cell that no longer exists after a reread just leaves nothing selected.
import { getRouteApi } from "@tanstack/react-router";
import { Alert, Flex, Skeleton, Typography, theme } from "antd";
import { useMemo, useRef } from "react";
import { errorTitle } from "../../api/client.ts";
import { useAlbum, useAlbumCells } from "../../api/queries/albums.ts";
import { useProducts } from "../../api/queries/games.ts";
import { PageContainer } from "../../components/page-container.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { ALBUM_STATE } from "../../dicts/index.ts";
import { CellPanel } from "./cell-panel.tsx";
import { HeaderActions } from "./header-actions.tsx";
import { findCell, slotRows } from "./model.ts";
import { SlotMap } from "./slot-map.tsx";
import { SlotRows, type SlotRowsHandle } from "./slot-rows.tsx";

const route = getRouteApi("/games/$gameId/albums/$albumId");

const MAP_WIDTH = 160;
const PANEL_WIDTH = 300;

export function AlbumEditorPage() {
  const { gameId, albumId } = route.useParams();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const { token } = theme.useToken();
  const head = useAlbum(gameId, albumId);
  const cells = useAlbumCells(gameId, albumId);
  const products = useProducts(gameId);
  const rowsRef = useRef<SlotRowsHandle>(null);

  const album = head.data?.album;
  const rows = useMemo(
    () => (album && cells.data ? slotRows(album, cells.data.cells) : undefined),
    [album, cells.data],
  );
  const productById = useMemo(
    () => new Map((products.data?.items ?? []).map((product) => [product.id, product])),
    [products.data],
  );

  const error = head.error ?? cells.error ?? products.error;
  if (error !== null)
    return (
      <PageContainer title="册编辑">
        <Alert type="error" showIcon title={errorTitle(error)} />
      </PageContainer>
    );
  if (album === undefined || rows === undefined || cells.data === undefined || products.data === undefined)
    return (
      <PageContainer title="册编辑">
        <Skeleton active paragraph={{ rows: 8 }} />
      </PageContainer>
    );

  const selected = findCell(rows, search.cell);
  const select = (cellId: string) => void navigate({ search: { cell: cellId }, replace: true });
  const pickSlot = (index: number) => {
    rowsRef.current?.scrollToSlot(index);
    const first = rows[index]?.cells[0];
    if (first !== undefined) select(first.id);
  };
  const locate = (cellId: string) => {
    const place = findCell(rows, cellId);
    return place ? `#${place.row.index + 1} ${place.row.slot.name} · 第 ${place.position + 1} 格` : "已不存在的格";
  };
  const sticky = { position: "sticky", top: 0, alignSelf: "start" } as const;

  return (
    <PageContainer
      title={
        <Flex align="center" gap="small">
          {album.name}
          <DictTag dict={ALBUM_STATE} value={album.state} />
        </Flex>
      }
      extra={<HeaderActions gameId={gameId} album={album} cells={cells.data} products={products.data.items} />}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: `${MAP_WIDTH}px minmax(0, 1fr) ${PANEL_WIDTH}px`,
          gap: token.marginMD,
          alignItems: "start",
        }}
      >
        <div style={{ ...sticky, paddingTop: token.paddingXS }}>
          <SlotMap rows={rows} selectedSlotId={selected?.row.slot.id} onPick={pickSlot} />
        </div>
        <SlotRows
          ref={rowsRef}
          gameId={gameId}
          rows={rows}
          products={productById}
          selectedCellId={selected?.cell.id}
          onSelect={select}
        />
        <aside style={{ ...sticky, paddingTop: token.paddingXS }}>
          {selected === undefined ? (
            <Typography.Text type="secondary">选择一格，查看它的件与候选</Typography.Text>
          ) : (
            <CellPanel
              key={selected.cell.id}
              gameId={gameId}
              albumId={albumId}
              place={selected}
              product={productById.get(selected.cell.product_id)}
              edit={album.actions.edit}
              locate={locate}
            />
          )}
        </aside>
      </div>
    </PageContainer>
  );
}
