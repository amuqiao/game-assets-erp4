// The test difficulty curve as the platform's curve declaration, built from the same rows the generator uses.
import type { CurveDeclaration, CurveRow } from "@erp4/sdk";
import { CYCLE_ROWS, INITIAL_ROWS, type LevelRow } from "../shared/index.ts";

const rowOf = (row: LevelRow): CurveRow => ({
  key: row.key,
  match: { attributes: { curve_key: row.key } },
  ranges: {
    width: { min: row.side.min, max: row.side.max },
    height: { min: row.side.min, max: row.side.max },
    columns: { min: row.columns, max: row.columns },
    cars: { min: row.cars.min, max: row.cars.max },
  },
});

/** The k-th level of an album wants row k of `initial`, then the cycle repeats (ADR-0026 §4). */
export const levelCurve: CurveDeclaration = {
  product: "level",
  initial: INITIAL_ROWS.map(rowOf),
  cycle: CYCLE_ROWS.map(rowOf),
};
