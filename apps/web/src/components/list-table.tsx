// The table of every list (ADR-0032 §2, §4; ADR-0034 §2). It takes data, it never fetches. Widths: a column nobody has
// dragged is as wide as its content (`tableLayout="auto"`, the table fills the page); dragging a header's right edge
// (react-resizable, as in antd's "resizable column" example) starts from the column's rendered width, and the dragged
// width is kept in this browser under `widthKey`. The header sticks cell by cell (CSS sticky, top 0) at the top of the
// page body, which is the scroll area; antd's `scroll` and `sticky` are not used — the first makes the table its own
// scroll box (sticky stops working), the second splits the header into a measured second table.
import { Table, type TableColumnType, theme } from "antd";
import { type ReactNode, type ThHTMLAttributes, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Resizable, type ResizeCallbackData } from "react-resizable";

export interface ListColumn<T> extends Omit<TableColumnType<T>, "key" | "width" | "onHeaderCell"> {
  readonly key: string;
  /** Short ids, states, times and numbers stay on one line (ADR-0034 §2). */
  readonly nowrap?: boolean;
}

export interface ListTableProps<T> {
  readonly dataSource: readonly T[];
  readonly total: number;
  readonly loading: boolean;
  readonly columns: readonly ListColumn<T>[];
  readonly rowKey: (row: T) => string;
  /** localStorage key of the dragged widths; carries the game id (ADR-0031 §3). */
  readonly widthKey: string;
  /** Whole-row click opens the row's object (ADR-0034 §4). */
  readonly onRowClick?: (row: T) => void;
  /** The row whose object is open in the drawer. */
  readonly activeRowKey?: string | undefined;
  /** Server-side paging; without it the table pages its rows locally (registry data, ADR-0034 §1). */
  readonly page?: { readonly current: number; readonly pageSize: number; readonly onChange: (page: number) => void };
  /**
   * Server-side sorting: a header with `sorter: true` and a controlled `sortOrder` reports clicks here (the column's
   * key and the next order, null when the sort is cleared); the page writes it into the URL and fetches.
   */
  readonly onSort?: (key: string, order: SortOrder) => void;
  /** The always-present first checkbox column (ADR-0034 §3); kept across pages (`useSelection`). */
  readonly selection?: { readonly keys: readonly string[]; readonly onChange: (keys: string[]) => void };
  /** Rows that unfold (a Job's children): which rows can, and what shows under an unfolded row. */
  readonly expandable?: { readonly rowExpandable: (row: T) => boolean; readonly render: (row: T) => ReactNode };
}

export type SortOrder = "ascend" | "descend" | null;

export const MIN_COLUMN_WIDTH = 48;
export const MAX_COLUMN_WIDTH = 800;
const LOCAL_PAGE_SIZE = 50;
const KEY_STEP = 8;
const STICKY = { position: "sticky", top: 0, zIndex: 3 } as const;
const HANDLE = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  width: 8,
  padding: 0,
  border: 0,
  background: "transparent",
  cursor: "col-resize",
  zIndex: 1,
  touchAction: "none",
} as const;

type Widths = Readonly<Record<string, number>>;

const storageKey = (widthKey: string) => `erp4:column-widths:${widthKey}`;

function readWidths(widthKey: string): Widths {
  const raw = localStorage.getItem(storageKey(widthKey));
  if (raw === null) return {};
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null) throw new Error(`column widths of ${widthKey} are not an object`);
  return Object.fromEntries(
    Object.entries(parsed).filter((entry): entry is [string, number] => typeof entry[1] === "number"),
  );
}

interface HeaderCellProps extends ThHTMLAttributes<HTMLTableCellElement> {
  readonly width?: number;
  readonly label?: string;
  /** Sets the width from the current one (undefined while automatic); `done` keeps it in this browser. */
  readonly onWidth?: (update: (current: number | undefined) => number, done: boolean) => void;
}

function HeaderCell({ width, label, onWidth, style, children, ...rest }: HeaderCellProps) {
  const cell = useRef<HTMLTableCellElement>(null);
  const [measured, setMeasured] = useState<number | undefined>(undefined);
  const th = (
    <th {...rest} ref={cell} style={{ ...style, ...STICKY }}>
      {children}
    </th>
  );
  if (onWidth === undefined) return th;
  const resize = (done: boolean) => (_: unknown, data: ResizeCallbackData) => onWidth(() => data.size.width, done);
  return (
    <Resizable
      width={width ?? measured ?? MIN_COLUMN_WIDTH}
      height={0}
      axis="x"
      minConstraints={[MIN_COLUMN_WIDTH, 0]}
      maxConstraints={[MAX_COLUMN_WIDTH, 0]}
      draggableOpts={{ enableUserSelectHack: false }}
      onResize={resize(false)}
      onResizeStop={resize(true)}
      handle={
        <button
          type="button"
          aria-label={`调整「${label ?? ""}」列宽`}
          // The drag starts from the rendered width: measured before react-draggable reads `width` on mousedown.
          onPointerDown={() => flushSync(() => setMeasured(cell.current?.offsetWidth))}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            const step = event.key === "ArrowRight" ? KEY_STEP : -KEY_STEP;
            const rendered = cell.current?.offsetWidth ?? MIN_COLUMN_WIDTH;
            onWidth((current) => (current ?? rendered) + step, true);
          }}
          style={HANDLE}
        />
      }
    >
      {th}
    </Resizable>
  );
}

export function ListTable<T extends object>({
  dataSource,
  total,
  loading,
  columns,
  rowKey,
  widthKey,
  onRowClick,
  activeRowKey,
  page,
  onSort,
  selection,
  expandable,
}: ListTableProps<T>) {
  const { token } = theme.useToken();
  const [widths, setWidths] = useState<Widths>(() => readWidths(widthKey));
  const setWidth = (key: string, update: (current: number | undefined) => number, done: boolean) =>
    setWidths((prev) => {
      const width = Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, update(prev[key]))));
      const next = { ...prev, [key]: width };
      // Idempotent, so safe where React runs an updater twice.
      if (done) localStorage.setItem(storageKey(widthKey), JSON.stringify(next));
      return next;
    });
  const tableColumns = columns.map(({ nowrap, ...column }): TableColumnType<T> => {
    const width = widths[column.key];
    return {
      ...column,
      ...(width === undefined ? {} : { width }),
      ...(nowrap ? { onCell: () => ({ style: { whiteSpace: "nowrap" } }) } : {}),
      onHeaderCell: () =>
        ({
          width,
          label: typeof column.title === "string" ? column.title : column.key,
          onWidth: (update: (current: number | undefined) => number, done: boolean) =>
            setWidth(column.key, update, done),
        }) as HeaderCellProps,
    };
  });
  return (
    <Table<T>
      size="small"
      tableLayout="auto"
      loading={loading}
      dataSource={dataSource as T[]}
      columns={tableColumns}
      rowKey={rowKey}
      components={{ header: { cell: HeaderCell } }}
      {...(selection
        ? {
            rowSelection: {
              selectedRowKeys: [...selection.keys],
              preserveSelectedRowKeys: true,
              onChange: (keys) => selection.onChange(keys.map(String)),
            },
          }
        : {})}
      {...(expandable
        ? { expandable: { rowExpandable: expandable.rowExpandable, expandedRowRender: expandable.render } }
        : {})}
      onChange={(_pagination, _filters, sorter, extra) => {
        if (extra.action !== "sort" || onSort === undefined || Array.isArray(sorter)) return;
        onSort(String(sorter.columnKey), sorter.order ?? null);
      }}
      pagination={
        page
          ? { current: page.current, pageSize: page.pageSize, total, onChange: page.onChange, showSizeChanger: false }
          : { pageSize: LOCAL_PAGE_SIZE, total, hideOnSinglePage: true, showSizeChanger: false }
      }
      onRow={(row) => {
        if (onRowClick === undefined) return {};
        const active = activeRowKey !== undefined && rowKey(row) === activeRowKey;
        return {
          tabIndex: 0,
          "aria-selected": active,
          style: { cursor: "pointer", ...(active ? { background: token.controlItemBgActive } : {}) },
          onClick: (event) => {
            // A control inside the row (a link, a button, the checkbox or expand cell) does its own thing.
            const control = "button, a, input, label, .ant-table-selection-column, .ant-table-row-expand-icon-cell";
            if ((event.target as Element).closest(control)) return;
            onRowClick(row);
          },
          onKeyDown: (event) => {
            if (event.key !== "Enter" || event.target !== event.currentTarget) return;
            event.preventDefault();
            onRowClick(row);
          },
        };
      }}
    />
  );
}

/** Renders a value that may be missing as an em dash. */
export const orDash = (value: ReactNode): ReactNode =>
  value === null || value === undefined || value === "" ? "—" : value;
