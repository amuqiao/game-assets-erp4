// Conformance vectors (ADR-0028 §3): what the shared rules produce for fixed inputs, as plain JSON. The player side
// recomputes every entry with its own copy of the loaded rules and compares; a difference means the two ends no longer
// agree. Everything here is derived from the code in this directory, so the vectors cannot go stale.
import { type Grid, pixelize } from "./art.ts";
import { buildLevel } from "./generate.ts";
import { LEVEL_FORMAT, type LevelInput, levelJson, type RunOutcome, simulate, type TestLevel } from "./level.ts";
import { mulberry32, SEED_LIMIT } from "./random.ts";
import { INITIAL_ROWS, levelRowByKey } from "./rows.ts";

export const VECTORS_FORMAT = "bead-bus-test-vectors@0";

export interface RandomVector {
  readonly seed: number;
  /** The first values of `mulberry32(seed)`, each times 2^32 (an exact integer). */
  readonly values: readonly number[];
}

export interface PixelizeVector {
  readonly width: number;
  readonly height: number;
  /** RGBA8 as lower-case hex. */
  readonly rgba: string;
  readonly out: { readonly width: number; readonly height: number };
  readonly grid: Grid;
}

export interface RunVector {
  readonly name: string;
  /** The level file's JSON text, as stored. */
  readonly level: string;
  readonly inputs: readonly LevelInput[];
  readonly expected: RunOutcome;
}

export interface ConformanceVectors {
  readonly format: typeof VECTORS_FORMAT;
  readonly random: readonly RandomVector[];
  readonly pixelize: readonly PixelizeVector[];
  readonly runs: readonly RunVector[];
}

const hex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

/** A fixed 8×8 test image: four colour quadrants with a transparent corner and one near-white pixel. */
function testImage(): { width: number; height: number; data: Uint8Array } {
  const width = 8;
  const height = 8;
  const data = new Uint8Array(width * height * 4);
  const quadrant = [
    [220, 50, 47],
    [60, 170, 70],
    [50, 90, 200],
    [250, 220, 40],
  ] as const;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [r, g, b] = quadrant[(y >= 4 ? 2 : 0) + (x >= 4 ? 1 : 0)] as readonly [number, number, number];
      data.set([r, g, b, x < 2 && y < 2 ? 0 : 255], (y * width + x) * 4);
    }
  data.set([250, 250, 250, 255], (7 * width + 7) * 4);
  return { width, height: height, data };
}

/** Small hand-made levels for the rule edges: a win, a waiting bead boarding later, overflow, timeout, illegal inputs. */
function handLevels(): { name: string; level: TestLevel; inputs: LevelInput[] }[] {
  const base = {
    format: LEVEL_FORMAT,
    seed: 0,
    width: 3,
    height: 1,
    grid: ["121"],
    dock: 2,
    waiting: 1,
    columns: [[{ color: 1, seats: 2 }], [{ color: 2, seats: 1 }]],
    witness: [],
  } satisfies TestLevel;
  return [
    {
      name: "win with a waiting bead",
      level: base,
      inputs: [
        { tick: 0, column: 0 },
        { tick: 1, column: 1 },
      ],
    },
    { name: "overflow", level: { ...base, waiting: 0 }, inputs: [{ tick: 1, column: 1 }] },
    { name: "timeout", level: base, inputs: [{ tick: 0, column: 0 }] },
    {
      name: "dock full",
      level: { ...base, dock: 1 },
      inputs: [
        { tick: 0, column: 0 },
        { tick: 1, column: 1 },
      ],
    },
    {
      name: "empty column",
      level: base,
      inputs: [
        { tick: 0, column: 1 },
        { tick: 1, column: 1 },
      ],
    },
    { name: "no such column", level: base, inputs: [{ tick: 0, column: 5 }] },
    {
      name: "inputs out of order",
      level: base,
      inputs: [
        { tick: 2, column: 0 },
        { tick: 2, column: 1 },
      ],
    },
  ];
}

export function buildVectors(): ConformanceVectors {
  const random = [0, 1, 2 ** 31, SEED_LIMIT - 1].map((seed): RandomVector => {
    const next = mulberry32(seed);
    return { seed, values: [next(), next(), next(), next(), next()].map((x) => x * SEED_LIMIT) };
  });
  const image = testImage();
  const pixelizeVectors = [
    [8, 8],
    [4, 4],
    [3, 5],
  ].map(([width, height]): PixelizeVector => {
    const out = { width: width as number, height: height as number };
    return {
      width: image.width,
      height: image.height,
      rgba: hex(image.data),
      out,
      grid: pixelize(image, out.width, out.height),
    };
  });
  const grid = pixelize(image, 8, 8);
  const generated = INITIAL_ROWS.map((row, i) => {
    const level = buildLevel(grid, 100 + i, levelRowByKey(row.key)).level;
    return { name: `generated ${row.key}`, level, inputs: [...level.witness] };
  });
  const runs = [...handLevels(), ...generated].map(
    (entry): RunVector => ({
      name: entry.name,
      level: levelJson(entry.level),
      inputs: entry.inputs,
      expected: simulate(entry.level, entry.inputs),
    }),
  );
  return { format: VECTORS_FORMAT, random, pixelize: pixelizeVectors, runs };
}
