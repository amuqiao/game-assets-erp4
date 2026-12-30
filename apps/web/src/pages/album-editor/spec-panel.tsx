// What the manifest asks of a slot and what stops the album from publishing (ADR-0042 §9, ADR-0036 册编辑): the
// selected slot's `spec` (as the game wrote it) with the conditions computed from it (read only: the API computes them,
// the page judges nothing), and the list of unsatisfied places — a slot gone from the manifest, a cell whose item no
// longer meets the conditions (both from `AlbumCells.problems`), an empty cell of a slot (read off the cells) — each
// with its reason and a link that selects it.
import { Button, Flex, Typography, theme } from "antd";
import type { AlbumCells, Slot } from "../../api/queries/albums.ts";
import type { Product } from "../../api/queries/games.ts";
import { conditionFields, describeCondition } from "../../lib/conditions.ts";
import type { SlotRow } from "./model.ts";

export interface UnsatisfiedPlace {
  readonly key: string;
  readonly slotIndex: number | undefined;
  readonly cellId: string | undefined;
  readonly where: string;
  readonly reason: string;
}

/** The unsatisfied places in album order: server problems first for a slot, then its empty cells. */
export function unsatisfiedPlaces(rows: readonly SlotRow[], problems: AlbumCells["problems"]): UnsatisfiedPlace[] {
  const problemRows = problems.map((problem, at) => {
    if (problem.slot_index === undefined)
      return { key: "p" + at, slotIndex: undefined, cellId: undefined, where: "整册", reason: problem.message };
    const row = rows[problem.slot_index];
    if (row === undefined) throw new Error(`problem points at slot ${problem.slot_index}, which the album lacks`);
    const position = problem.cell_id === undefined ? -1 : row.cells.findIndex((c) => c.id === problem.cell_id);
    return {
      key: `p${at}`,
      slotIndex: problem.slot_index,
      cellId: problem.cell_id,
      where: `#${row.index + 1} ${row.slot.name}${position >= 0 ? ` · 第 ${position + 1} 格` : ""}`,
      reason: problem.message,
    };
  });
  const empties = rows.flatMap((row) =>
    row.cells.flatMap((cell, position) =>
      cell.item === null && row.status !== "omitted"
        ? [
            {
              key: `e${cell.id}`,
              slotIndex: row.index,
              cellId: cell.id,
              where: `#${row.index + 1} ${row.slot.name} · 第 ${position + 1} 格`,
              reason: "必填的格还空着",
            },
          ]
        : [],
    ),
  );
  return [...problemRows, ...empties].sort((a, b) => (a.slotIndex ?? -1) - (b.slotIndex ?? -1));
}

export function SlotSpec({
  slot,
  conditionsOf,
}: {
  readonly slot: Slot;
  readonly conditionsOf: (line: Slot["conditions"][number]) => string;
}) {
  const { token } = theme.useToken();
  return (
    <Flex vertical gap={4} role="region" aria-label="册位的规格">
      <Typography.Text strong>规格</Typography.Text>
      {slot.spec === null ? (
        <Typography.Text type="secondary">这个册位没有规格</Typography.Text>
      ) : (
        <pre
          style={{
            margin: 0,
            padding: token.paddingXS,
            background: token.colorFillQuaternary,
            borderRadius: token.borderRadius,
            fontFamily: token.fontFamilyCode,
            fontSize: token.fontSizeSM,
            whiteSpace: "pre-wrap",
            wordBreak: "break-all",
          }}
        >
          {JSON.stringify(slot.spec, null, 2)}
        </pre>
      )}
      <Typography.Text strong>条件</Typography.Text>
      {slot.conditions.length === 0 ? (
        <Typography.Text type="secondary">没有条件</Typography.Text>
      ) : (
        <ul aria-label="册位的条件" style={{ margin: 0, paddingInlineStart: token.paddingMD }}>
          {slot.conditions.map(conditionsOf).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </Flex>
  );
}

/** A condition as one line, named by the attribute titles of the product the slot's cells ask for. */
export const conditionLine =
  (products: ReadonlyMap<string, Product>, productId: string) => (condition: Slot["conditions"][number]) => {
    const product = products.get(productId);
    return describeCondition(condition, product === undefined ? [] : conditionFields(product, [...products.values()]));
  };

export function UnsatisfiedList({
  places,
  onLocate,
}: {
  readonly places: readonly UnsatisfiedPlace[];
  readonly onLocate: (place: UnsatisfiedPlace) => void;
}) {
  const { token } = theme.useToken();
  if (places.length === 0) return null;
  return (
    <Flex vertical gap={4} role="region" aria-label="未满足的格">
      <Typography.Text strong>未满足（{places.length}）</Typography.Text>
      <ul style={{ margin: 0, padding: 0, listStyle: "none", maxHeight: 240, overflowY: "auto" }}>
        {places.map((place) => (
          <li key={place.key} style={{ padding: `${token.paddingXXS}px 0` }}>
            {place.slotIndex === undefined ? (
              <Typography.Text>{place.where}</Typography.Text>
            ) : (
              <Button type="link" size="small" style={{ padding: 0, height: "auto" }} onClick={() => onLocate(place)}>
                {place.where}
              </Button>
            )}
            <Typography.Text type="secondary"> {place.reason}</Typography.Text>
          </li>
        ))}
      </ul>
    </Flex>
  );
}
