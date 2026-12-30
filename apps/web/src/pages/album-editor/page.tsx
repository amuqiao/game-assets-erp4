// 册编辑 (ADR-0032 §3 编辑器 template, ADR-0036): the header carries the album's name, its state and its actions; the
// body — the page's one scroll area — holds the slot map (left, sticky), the slot rows (middle, virtualized against the
// body) and the right-hand panel (sticky): the plan being previewed, the export being watched and the selected cell.
// The selected cell, the allocation Job (`plan`) and the export Job (`export`) live in the URL, so rereads (after a
// `412` or a refused write) and reloads keep them; a cell that no longer exists after a reread just leaves nothing
// selected. Opening an album records it for the home page's 「继续上次的册」.
import { getRouteApi } from "@tanstack/react-router";
import { Alert, Button, Flex, Skeleton, Tag, Tooltip, Typography, theme } from "antd";
import { useEffect, useMemo, useRef } from "react";
import { errorTitle } from "../../api/client.ts";
import { useAlbum, useAlbumCells, useExporters } from "../../api/queries/albums.ts";
import { useProducts } from "../../api/queries/games.ts";
import { rememberAlbum } from "../../app/recent-albums.ts";
import { SharedOutputs } from "../../components/content/contract-position.tsx";
import { PageContainer } from "../../components/page-container.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { ALBUM_STATE } from "../../dicts/index.ts";
import { CellPanel } from "./cell-panel.tsx";
import { ExportPanel } from "./export-panel.tsx";
import { HeaderActions } from "./header-actions.tsx";
import { findCell, slotRows } from "./model.ts";
import { PlanPanel, usePlanPreview } from "./plan-panel.tsx";
import { PublishPanel } from "./publish-panel.tsx";
import { ReviewNotes } from "./review-notes.tsx";
import type { AlbumEditorSearch } from "./search.ts";
import { SlotMap } from "./slot-map.tsx";
import { SlotRows, type SlotRowsHandle } from "./slot-rows.tsx";
import { conditionLine, SlotSpec, UnsatisfiedList, unsatisfiedPlaces } from "./spec-panel.tsx";
import { UnapprovedNotice } from "./unapproved-notice.tsx";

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
  const exporters = useExporters(gameId);
  const rowsRef = useRef<SlotRowsHandle>(null);

  const album = head.data?.album;
  const contract = exporters.data?.items
    .find((e) => e.format === album?.exporter)
    ?.contracts?.find((c) => c.digest === album?.manifest?.contract_digest);
  const rows = useMemo(
    () =>
      album && cells.data
        ? slotRows(album, cells.data.cells, new Set(contract?.slots.filter((s) => s.optional).map((s) => s.name)))
        : undefined,
    [album, cells.data, contract],
  );
  const productById = useMemo(
    () => new Map((products.data?.items ?? []).map((product) => [product.id, product])),
    [products.data],
  );
  const plan = usePlanPreview(gameId, search.plan, productById);
  const albumName = album?.name;
  useEffect(() => {
    if (albumName !== undefined) rememberAlbum(gameId, { id: albumId, name: albumName });
  }, [gameId, albumId, albumName]);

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
  const patch = (next: Partial<AlbumEditorSearch>) =>
    void navigate({ search: (prev) => ({ ...prev, ...next }), replace: true });
  const select = (cellId: string) => patch({ cell: cellId });
  const pickSlot = (index: number) => {
    rowsRef.current?.scrollToSlot(index);
    const first = rows[index]?.cells[0];
    if (first !== undefined) select(first.id);
  };
  const locateProblem = (problem: { readonly cell_id?: string; readonly slot_index?: number }) => {
    const place = findCell(rows, problem.cell_id);
    if (place !== undefined) {
      rowsRef.current?.scrollToSlot(place.row.index);
      select(place.cell.id);
    } else if (problem.slot_index !== undefined) pickSlot(problem.slot_index);
  };
  const whereProblem = (problem: { readonly cell_id?: string; readonly slot_index?: number }) => {
    if (problem.cell_id !== undefined) return locate(problem.cell_id);
    const row = problem.slot_index === undefined ? undefined : rows[problem.slot_index];
    return row === undefined ? null : `#${row.index + 1} ${row.slot.name}`;
  };
  const locate = (cellId: string) => {
    const place = findCell(rows, cellId);
    return place ? `#${place.row.index + 1} ${place.row.slot.name} · 第 ${place.position + 1} 格` : "已不存在的格";
  };
  const unsatisfied = unsatisfiedPlaces(rows, cells.data.problems);
  const locatePlace = (place: { readonly slotIndex: number | undefined; readonly cellId: string | undefined }) =>
    place.slotIndex !== undefined &&
    locateProblem({ slot_index: place.slotIndex, ...(place.cellId === undefined ? {} : { cell_id: place.cellId }) });
  const selectedGhost = selected === undefined ? undefined : plan.ghostOf?.(selected.cell);
  const planSelection =
    selected === undefined || selectedGhost === undefined
      ? undefined
      : { cellId: selected.cell.id, label: selectedGhost.label };
  const inspecting =
    selected !== undefined ||
    unsatisfied.length > 0 ||
    search.publish !== undefined ||
    search.plan !== undefined ||
    search.export !== undefined;
  const sticky = { position: "sticky", top: 0, alignSelf: "start" } as const;

  return (
    <PageContainer
      title={
        <Flex align="center" gap="small">
          {album.name}
          <DictTag dict={ALBUM_STATE} value={album.state} />
          {album.manifest === null ? null : (
            <Tooltip title={`清单摘要 ${album.manifest.digest}`}>
              <Tag>
                {contract
                  ? contract.id +
                    " v" +
                    contract.version +
                    " · 已填 " +
                    cells.data.cells.filter((c) => c.item !== null).length +
                    "/" +
                    cells.data.cells.length
                  : "包 " + album.manifest.pack}
              </Tag>
            </Tooltip>
          )}
        </Flex>
      }
      extra={
        <HeaderActions
          gameId={gameId}
          album={album}
          cells={cells.data}
          products={products.data.items}
          onPlan={(jobId) => patch({ plan: jobId })}
          onExport={(jobId) => patch({ export: jobId })}
          onPublish={(jobId) => patch({ publish: jobId })}
        />
      }
    >
      {album.state === "PUBLISHED" && album.release_formats.length > 0 && album.archives.length === 0 ? (
        <Alert
          type="warning"
          showIcon
          title="此册为已冻结的旧发布"
          description="旧发布没有固定归档。可复制为草稿，重新审核并发布后导出。已替代的旧册可移入回收站，恢复后为草稿。"
        />
      ) : null}
      <UnapprovedNotice gameId={gameId} album={album} cells={cells.data} products={productById} />
      <ReviewNotes cells={cells.data} />
      <div
        style={{
          display: "grid",
          gridTemplateColumns: `${MAP_WIDTH}px minmax(0, 1fr)${inspecting ? ` ${PANEL_WIDTH}px` : ""}`,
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
          ghostOf={search.plan === undefined ? undefined : plan.ghostOf}
        />
        {inspecting && (
          <aside
            aria-label="册位检查"
            style={{
              ...sticky,
              padding: token.paddingSM,
              background: token.colorBgContainer,
              borderRadius: token.borderRadiusLG,
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            {selected && (
              <Flex justify="space-between" align="center">
                <Typography.Text strong>册位检查</Typography.Text>
                <Button type="text" size="small" onClick={() => patch({ cell: undefined })}>
                  取消选中
                </Button>
              </Flex>
            )}
            {search.publish === undefined ? null : (
              <PublishPanel
                key={search.publish}
                gameId={gameId}
                albumId={albumId}
                jobId={search.publish}
                onClose={() => patch({ publish: undefined })}
              />
            )}
            {search.plan === undefined ? null : (
              <PlanPanel
                key={search.plan}
                gameId={gameId}
                albumId={albumId}
                plan={plan}
                locate={locate}
                selection={planSelection}
                onClose={() => patch({ plan: undefined })}
              />
            )}
            {search.export === undefined ? null : (
              <ExportPanel
                key={search.export}
                gameId={gameId}
                jobId={search.export}
                where={whereProblem}
                onLocate={locateProblem}
                onClose={() => patch({ export: undefined })}
              />
            )}
            <UnsatisfiedList places={unsatisfied} onLocate={locatePlace} />
            {selected && contract?.slots.some((s) => s.name === selected.row.slot.name && s.optional) && (
              <Typography.Text type="secondary">可选位置 · 留空后导入整册会移除该资源</Typography.Text>
            )}
            {selected && contract && <SharedOutputs contract={contract} name={selected.row.slot.name} />}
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
            {selected === undefined ? null : (
              <SlotSpec slot={selected.row.slot} conditionsOf={conditionLine(productById, selected.cell.product_id)} />
            )}
          </aside>
        )}
      </div>
    </PageContainer>
  );
}
