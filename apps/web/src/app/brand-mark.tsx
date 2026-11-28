// The mark (ADR-0035 §1): a G of 7×7 pixel cells in the primary colour, the cell at its opening amber. The same shape is
// the browser tab's icon (`public/favicon.svg`).
import { theme } from "antd";
import { BRAND_SPARK } from "./theme.ts";

/** The G's cells, `[x, y, width, height]` on the 7×7 grid. */
const CELLS = [
  [1, 0, 5, 1],
  [0, 1, 2, 5],
  [1, 6, 5, 1],
  [5, 4, 2, 2],
  [3, 3, 1, 1],
  [5, 3, 2, 1],
] as const;

export function BrandMark({ size }: { readonly size: number }) {
  const { token } = theme.useToken();
  return (
    <svg width={size} height={size} viewBox="0 0 7 7" shapeRendering="crispEdges" aria-hidden="true">
      {CELLS.map(([x, y, width, height]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={width} height={height} fill={token.colorPrimary} />
      ))}
      <rect x={4} y={3} width={1} height={1} fill={BRAND_SPARK} />
    </svg>
  );
}
