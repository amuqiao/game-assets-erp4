// Measure per-dispatch (dispatchInto via Arena.expand) cost along random playouts on base levels.
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
const [repo, ...pngs] = process.argv.slice(2);
const R = `${repo}/games/bead-bus2/src`;
const S = await import(`${R}/shared/index.ts`);
const { readArtworkPng } = await import(`${R}/server/art/artwork-file.ts`);
const { Arena } = await import(`${R}/shared/solver/arena.ts`);
for (const png of pngs) {
  const read = readArtworkPng(new Uint8Array(readFileSync(png)));
  const grid = read.grid;
  const size = S.sizeOf(grid.width, grid.height);
  const fleet = S.deriveFleet(S.beadCounts(grid.rows), size.seatCap);
  const base = S.buildBase({ layout: "peel_round_robin", grid, fleet, columns: size.columns, candidate: S.STREAMS.candidate(1n, 0), start: 0 });
  const geo = new S.Geometry(grid.width, grid.height, grid.rows);
  const board = new S.Board(geo, base.columns);
  const core = S.coreFor(board);
  const step = new Arena(core, 1);
  const rng = new S.Mulberry32(7);
  const W = core.width;
  const cur = new Uint8Array(W);
  let expands = 0, legal = 0, steps = 0, wins = 0, games = 0;
  const t0 = performance.now();
  while (performance.now() - t0 < 3000) {
    cur.set(core.initial()); games++;
    for (;;) {
      if (core.isWin(cur, 0)) { wins++; break; }
      const n = step.expand(cur, 0, 0, true); expands++; legal += n;
      if (n === 0) break;
      const col = step.order[rng.below(n)];
      cur.set(step.buf.subarray(step.offset(0, col), step.offset(0, col) + W)); steps++;
    }
  }
  const ms = performance.now() - t0;
  console.log(JSON.stringify({ png: png.split("/").pop(), cars: fleet.length, cols: size.columns, games, stepsPerGame: +(steps / games).toFixed(1), legalPerExpand: +(legal / expands).toFixed(2), usPerDispatch: +((ms * 1000) / (expands * size.columns)).toFixed(1), usPerExpand: +((ms * 1000) / expands).toFixed(1), randWin: +(wins / games).toFixed(3) }));
}
