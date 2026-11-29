// The test difficulty curve as plain data (ADR-0030: row count and numbers are examples): three fixed rows, then two
// that repeat. `module.ts` turns it into the platform curve; the generator and the search read the same table, so
// "made for this row" and "meets this row" cannot drift apart.

export interface Span {
  readonly min: number;
  readonly max: number;
}

export interface LevelRow {
  readonly key: string;
  /** Artwork and level size, per side. */
  readonly side: Span;
  readonly columns: number;
  /** Seats of one generated car (the last car of a colour may have fewer). */
  readonly seats: Span;
  /** How many cars the level should have. */
  readonly cars: Span;
  /** How many beads may wait. */
  readonly waiting: number;
}

export const INITIAL_ROWS: readonly LevelRow[] = [
  { key: "p1", side: { min: 6, max: 8 }, columns: 2, seats: { min: 3, max: 5 }, cars: { min: 5, max: 18 }, waiting: 4 },
  {
    key: "p2",
    side: { min: 8, max: 12 },
    columns: 3,
    seats: { min: 3, max: 5 },
    cars: { min: 10, max: 40 },
    waiting: 4,
  },
  {
    key: "p3",
    side: { min: 10, max: 16 },
    columns: 3,
    seats: { min: 2, max: 4 },
    cars: { min: 20, max: 75 },
    waiting: 3,
  },
];

export const CYCLE_ROWS: readonly LevelRow[] = [
  {
    key: "c1",
    side: { min: 12, max: 20 },
    columns: 4,
    seats: { min: 2, max: 5 },
    cars: { min: 28, max: 100 },
    waiting: 3,
  },
  {
    key: "c2",
    side: { min: 16, max: 24 },
    columns: 4,
    seats: { min: 2, max: 4 },
    cars: { min: 55, max: 170 },
    waiting: 3,
  },
];

/** The row the `index`-th level of an album (from 0) is made for. */
export function levelRowAt(index: number): LevelRow {
  const row =
    index < INITIAL_ROWS.length ? INITIAL_ROWS[index] : CYCLE_ROWS[(index - INITIAL_ROWS.length) % CYCLE_ROWS.length];
  if (row === undefined) throw new RangeError(`no curve row at ${index}`);
  return row;
}

export function levelRowByKey(key: string): LevelRow {
  const row = [...INITIAL_ROWS, ...CYCLE_ROWS].find((r) => r.key === key);
  if (row === undefined) throw new RangeError(`unknown curve row ${key}`);
  return row;
}

/** What a level's measured attributes are checked against. */
export interface LevelFacts {
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly cars: number;
}

const within = (value: number, span: Span): boolean => value >= span.min && value <= span.max;

/** The names of the attributes that fall outside the row's ranges; empty when the level meets the row. */
export function rowMisses(row: LevelRow, facts: LevelFacts): string[] {
  return [
    ...(within(facts.width, row.side) ? [] : ["width"]),
    ...(within(facts.height, row.side) ? [] : ["height"]),
    ...(facts.columns === row.columns ? [] : ["columns"]),
    ...(within(facts.cars, row.cars) ? [] : ["cars"]),
  ];
}
