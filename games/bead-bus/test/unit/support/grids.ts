// Test grids that need nothing but the shared rules.
import { type Grid, mulberry32 } from "../../../src/shared/index.ts";

/** A random grid of `side`×`side` with about a quarter empty cells and colours 1..colors. */
export function randomGrid(side: number, seed: number, colors: number): Grid {
  const random = mulberry32(seed);
  const rows: string[] = [];
  for (let y = 0; y < side; y++) {
    let row = "";
    for (let x = 0; x < side; x++) row += random() < 0.25 ? "." : String(1 + Math.floor(random() * colors));
    rows.push(row);
  }
  return rows;
}
