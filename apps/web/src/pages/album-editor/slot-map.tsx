// The slot map (ADR-0032 §2 whitelist, ≤150 lines; ADR-0036 册编辑): one square per slot in album order, red / yellow
// / green for empty / partial / full (grey for a slot without cells), the selected slot outlined. Clicking a square
// asks the page to scroll that slot's row into view and select it. Squares shrink as slots grow, so a map of up to
// 1000 slots (ADR-0026 §2) stays within one screen beside the rows; nothing here scrolls on its own.
import { Flex, Typography, theme } from "antd";
import { SLOT_STATUS_TITLE, type SlotRow, type SlotStatus } from "./model.ts";

export interface SlotMapProps {
  readonly rows: readonly SlotRow[];
  readonly selectedSlotId: string | undefined;
  readonly onPick: (index: number) => void;
}

/** The square's edge in pixels by slot count. */
const squareSize = (count: number): number => (count > 300 ? 8 : count > 100 ? 12 : 18);

const LEGEND: readonly SlotStatus[] = ["empty", "partial", "full", "omitted"];

export function SlotMap({ rows, selectedSlotId, onPick }: SlotMapProps) {
  const { token } = theme.useToken();
  const colors: Readonly<Record<SlotStatus, string>> = {
    empty: token.colorError,
    partial: token.colorWarning,
    full: token.colorSuccess,
    omitted: token.colorTextQuaternary,
    none: token.colorFill,
  };
  const size = squareSize(rows.length);
  const gap = size > 10 ? 3 : 1;
  const counts: Record<SlotStatus, number> = { empty: 0, partial: 0, full: 0, omitted: 0, none: 0 };
  for (const row of rows) counts[row.status] += 1;

  return (
    <nav aria-label="册位地图">
      <Flex vertical gap="small">
        <Typography.Text strong>册位地图</Typography.Text>
        <Flex gap="small" wrap>
          {LEGEND.filter((s) => s !== "omitted" || counts.omitted > 0).map((status) => (
            <Flex key={status} align="center" gap={4}>
              <span
                aria-hidden
                style={{ width: 10, height: 10, borderRadius: 2, background: colors[status], display: "inline-block" }}
              />
              <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
                {SLOT_STATUS_TITLE[status]} {counts[status]}
              </Typography.Text>
            </Flex>
          ))}
        </Flex>
        <div style={{ display: "flex", flexWrap: "wrap", gap }}>
          {rows.map((row) => {
            const selected = row.slot.id === selectedSlotId;
            return (
              <button
                key={row.slot.id}
                type="button"
                data-status={row.status}
                aria-current={selected ? "true" : undefined}
                aria-label={`#${row.index + 1} ${row.slot.name}：${SLOT_STATUS_TITLE[row.status]} ${row.filled}/${row.cells.length}`}
                title={`#${row.index + 1} ${row.slot.name}（${row.filled}/${row.cells.length}）`}
                onClick={() => onPick(row.index)}
                style={{
                  width: size,
                  height: size,
                  padding: 0,
                  border: 0,
                  borderRadius: size > 10 ? 3 : 1,
                  background: colors[row.status],
                  outline: selected ? `2px solid ${token.colorPrimary}` : undefined,
                  outlineOffset: 1,
                  cursor: "pointer",
                }}
              />
            );
          })}
        </div>
      </Flex>
    </nav>
  );
}
