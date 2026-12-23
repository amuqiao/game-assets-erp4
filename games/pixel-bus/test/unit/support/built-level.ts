import { artworkGridOf, mergeToN } from "../../../src/server/index.ts";
import {
  beadCounts,
  buildBase,
  deriveFleet,
  type Level,
  PALETTE,
  readLevel,
  type SizeKey,
  STREAMS,
  sizePreset,
} from "../../../src/shared/index.ts";
import { presetGrid } from "./presets.ts";
/** 预设尺寸夹具的一关（`n` 给出时先合并到 n 色）：按 Smax 拆车，`peel_round_robin` 构造基础关。 */
export function makeLevel(size: SizeKey, n?: number): Level {
  const source = presetGrid(size);
  const full = { width: source.width, height: source.height, rows: [...source.rows] };
  const grid = n === undefined ? full : mergeToN(full, n).grid;
  const preset = sizePreset(size);
  const fleet = deriveFleet(beadCounts(grid.rows), preset.seatCap);
  for (let i = 0; i < 16; i++) {
    const built = buildBase({
      grid,
      fleet,
      columns: preset.columns,
      candidate: STREAMS.candidate(3n, i),
      start: 0,
    });
    if (!built.ok) continue;
    const read = readLevel(
      {
        format: "pixel-bus-level@2",
        artwork: artworkGridOf(grid),
        columns: built.columns,
        level_seed: "3",
        witness: built.witness,
      },
      PALETTE.map((p) => p.hex),
    );
    if (!read.ok) throw new Error(JSON.stringify(read.problems));
    return read.level;
  }
  throw new Error(`no base level for ${size}`);
}
