// The slot rows (ADR-0032 §2 whitelist, ≤300 lines): one fixed-height row per slot in album order — the slot's number,
// name and fill on the left, its cells side by side (an item's thumbnail and title, or an empty place showing the
// product it wants). Only the rows in view are rendered (@tanstack/react-virtual); the scroll element is the page
// body, the page's one scroll area (ADR-0032 §4), so the rows scroll with everything else instead of in a box of their
// own. Cells that do not fit a row's width scroll sideways inside that row. Rows are a fixed height, so jumping to a
// slot is arithmetic (`scrollToSlot`), not a measurement of rendered rows. A plan being previewed lays its ghost over
// a cell (`ghostOf`: the page composes it), and the tile's label says what the plan does there.
import { useVirtualizer } from "@tanstack/react-virtual";
import { Flex, Tooltip, Typography, theme } from "antd";
import { type ReactNode, type Ref, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Cell } from "../../api/queries/albums.ts";
import type { Product } from "../../api/queries/games.ts";
import { ItemThumb } from "../../components/item/item-thumb.tsx";
import { DictTag } from "../../components/status-tag.tsx";
import { ITEM_MARKS, SLOT_STATE } from "../../dicts/index.ts";
import { SLOT_STATUS_TITLE, type SlotRow } from "./model.ts";

/** Every row's height: padding, a 48 px thumbnail, its title line and room for the row's own sideways scrollbar. */
export const ROW_HEIGHT = 104;
/** Rows rendered beyond each edge of the view. */
export const OVERSCAN = 3;
const HEADER_WIDTH = 168;
const TILE_WIDTH = 72;
const THUMB = 48;

export interface SlotRowsHandle {
  /** Scrolls the page body so that the slot's row is at the top of the view. */
  readonly scrollToSlot: (index: number) => void;
}

/** What a previewed plan does to a cell: its words (added to the tile's label) and the ghost laid over the tile. */
export interface CellGhost {
  readonly label: string;
  readonly node: ReactNode;
}

export interface SlotRowsProps {
  readonly gameId: string;
  readonly rows: readonly SlotRow[];
  readonly products: ReadonlyMap<string, Product>;
  readonly selectedCellId: string | undefined;
  readonly onSelect: (cellId: string) => void;
  readonly ghostOf?: ((cell: Cell) => CellGhost | undefined) | undefined;
  readonly ref?: Ref<SlotRowsHandle>;
}

/** The page body this list scrolls in (`PageContainer`'s `[data-page-body]`). */
const scrollParent = (element: HTMLElement | null): HTMLElement | null =>
  element?.closest<HTMLElement>("[data-page-body]") ?? null;

/** Where the list starts inside its scroll element's content. */
function offsetIn(list: HTMLElement, body: HTMLElement): number {
  return list.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
}

export function SlotRows({ gameId, rows, products, selectedCellId, onSelect, ghostOf, ref }: SlotRowsProps) {
  const { token } = theme.useToken();
  const listRef = useRef<HTMLUListElement>(null);
  const [margin, setMargin] = useState(0);

  useLayoutEffect(() => {
    const list = listRef.current;
    const body = scrollParent(list);
    if (list === null || body === null) throw new Error("SlotRows must render inside a PageContainer body");
    setMargin(offsetIn(list, body));
  }, []);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollParent(listRef.current),
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
    scrollMargin: margin,
    getItemKey: (index) => rows[index]?.slot.id ?? index,
  });

  useImperativeHandle(
    ref,
    () => ({
      scrollToSlot: (index) => {
        const list = listRef.current;
        const body = scrollParent(list);
        if (list === null || body === null) return;
        body.scrollTo({ top: offsetIn(list, body) + index * ROW_HEIGHT });
      },
    }),
    [],
  );

  return (
    <ul
      ref={listRef}
      aria-label="册位"
      style={{ position: "relative", height: virtualizer.getTotalSize(), minWidth: 0, margin: 0, padding: 0 }}
    >
      {virtualizer.getVirtualItems().map((virtual) => {
        const row = rows[virtual.index];
        if (row === undefined) return null;
        return (
          <li
            key={virtual.key}
            aria-label={`#${row.index + 1} ${row.slot.name}`}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              height: ROW_HEIGHT,
              transform: `translateY(${virtual.start - margin}px)`,
              display: "flex",
              borderBottom: `1px solid ${token.colorBorderSecondary}`,
              background: token.colorBgContainer,
            }}
          >
            <SlotHeader row={row} />
            <div
              style={{
                flex: 1,
                minWidth: 0,
                display: "flex",
                alignItems: "center",
                gap: token.marginXS,
                overflowX: "auto",
                padding: `0 ${token.paddingXS}px`,
              }}
            >
              {row.cells.length === 0 ? (
                <Typography.Text type="secondary">这个册位没有格</Typography.Text>
              ) : (
                row.cells.map((cell, position) => (
                  <CellTile
                    key={cell.id}
                    gameId={gameId}
                    cell={cell}
                    position={position}
                    product={products.get(cell.product_id)}
                    selected={cell.id === selectedCellId}
                    onSelect={() => onSelect(cell.id)}
                    ghost={ghostOf?.(cell)}
                  />
                ))
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function SlotHeader({ row }: { readonly row: SlotRow }) {
  const { token } = theme.useToken();
  const dot = {
    empty: token.colorError,
    partial: token.colorWarning,
    full: token.colorSuccess,
    omitted: token.colorTextQuaternary,
    none: token.colorFill,
  }[row.status];
  return (
    <Flex
      vertical
      justify="center"
      gap={2}
      style={{
        width: HEADER_WIDTH,
        flex: "none",
        padding: `0 ${token.paddingSM}px`,
        borderRight: `1px solid ${token.colorBorderSecondary}`,
      }}
    >
      <Typography.Text ellipsis={{ tooltip: row.slot.brief ?? row.slot.name }}>
        <Typography.Text type="secondary">#{row.index + 1}</Typography.Text> {row.slot.title ?? row.slot.name}
        {row.slot.state === "STALE" ? <DictTag dict={SLOT_STATE} value="STALE" /> : null}
      </Typography.Text>
      <Flex align="center" gap={6}>
        <span aria-hidden style={{ width: 8, height: 8, borderRadius: "50%", background: dot }} />
        <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
          {SLOT_STATUS_TITLE[row.status]} {row.filled}/{row.cells.length}
        </Typography.Text>
      </Flex>
    </Flex>
  );
}

interface CellTileProps {
  readonly gameId: string;
  readonly cell: Cell;
  readonly position: number;
  readonly product: Product | undefined;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly ghost: CellGhost | undefined;
}

/** What a cell holds in words: the item's title, a purged item, or an empty place of its product. */
export function cellCaption(cell: Cell, product: Product | undefined): string {
  if (cell.item === null) return `空（${product?.title ?? cell.product_id}）`;
  return cell.item.purged ? "已清除的件" : cell.item.title;
}

function CellTile({ gameId, cell, position, product, selected, onSelect, ghost }: CellTileProps) {
  const { token } = theme.useToken();
  const item = cell.item;
  // 检查栏打开会缩窄中列，只平移这一行，保持纵向阅读位置。
  const tile = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = tile.current;
    const strip = el?.parentElement;
    if (!selected || !el || !strip) return;
    const box = el.getBoundingClientRect();
    const visible = strip.getBoundingClientRect();
    if (box.right > visible.right) strip.scrollLeft += box.right - visible.right;
    else if (box.left < visible.left) strip.scrollLeft += box.left - visible.left;
  }, [selected]);
  const caption = cellCaption(cell, product);
  const deleted = item !== null && !item.purged && item.deleted_at !== null;
  const previewItem = item !== null && !item.purged && item.thumbnail !== null && ghost === undefined ? item : null;
  const fullName = deleted ? `${caption}（${ITEM_MARKS.deleted.title}）` : caption;
  return (
    <div
      ref={tile}
      style={{
        position: "relative",
        width: TILE_WIDTH,
        flex: "none",
        background: selected ? token.colorPrimaryBg : "transparent",
        border: `${selected ? 2 : 1}px ${item === null ? "dashed" : "solid"} ${
          selected ? token.colorPrimary : token.colorBorder
        }`,
        borderRadius: token.borderRadius,
      }}
    >
      <Tooltip title={fullName} mouseEnterDelay={0.3}>
        <button
          type="button"
          aria-pressed={selected}
          aria-label={`第 ${position + 1} 格：${caption}${ghost ? `；方案：${ghost.label}` : ""}`}
          onClick={onSelect}
          style={{
            width: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 4,
            padding: 4,
            background: "transparent",
            border: 0,
            cursor: "pointer",
          }}
        >
          {item === null || item.purged || previewItem !== null ? (
            <div
              aria-hidden
              style={{
                width: THUMB,
                height: THUMB,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: token.colorTextQuaternary,
              }}
            >
              {item === null ? "空" : item.purged ? "—" : null}
            </div>
          ) : (
            <ItemThumb gameId={gameId} thumbnail={item.thumbnail} product={product} alt={item.title} size={THUMB} />
          )}
          <Typography.Text
            ellipsis
            {...(item === null ? { type: "secondary" as const } : {})}
            delete={deleted}
            style={{ width: "100%", fontSize: token.fontSizeSM, textAlign: "center" }}
          >
            {item === null ? (product?.title ?? cell.product_id) : caption}
          </Typography.Text>
          {ghost?.node}
        </button>
      </Tooltip>
      {/* 图片预览与选中格各有独立的点击和键盘入口。 */}
      {previewItem !== null ? (
        <div style={{ position: "absolute", top: 4, left: "50%", transform: "translateX(-50%)" }}>
          <ItemThumb
            gameId={gameId}
            thumbnail={previewItem.thumbnail}
            product={product}
            alt={previewItem.title}
            size={THUMB}
            preview
          />
        </div>
      ) : null}
    </div>
  );
}
