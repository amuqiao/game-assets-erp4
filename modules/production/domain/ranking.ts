// Ranking a production's items (ADR-0025 §1): the preference orders them, the first `recommend` are recommended.
// Without a preference the order is the production's own. Pure.

/** A candidate as a preference sees it (the SDK's `RankedCandidate`). */
export interface Candidate {
  readonly index: number;
  readonly attributes: Readonly<Record<string, unknown>>;
}

/** The part of a game's preference ranking uses (the SDK's `PreferenceDeclaration`). */
export interface Preference {
  readonly id: string;
  rank(candidates: readonly Candidate[]): readonly number[];
}

export interface Ranked {
  /** Index of the item in the production's output. */
  readonly index: number;
  /** 1-based. */
  readonly rank: number;
  readonly recommended: boolean;
}

/** Ranks the candidates; throws when the preference does not return every index exactly once. */
export function rank(
  candidates: readonly Candidate[],
  preference: Preference | undefined,
  recommend: number,
): Ranked[] {
  const order = preference === undefined ? candidates.map((c) => c.index) : [...preference.rank(candidates)];
  const expected = candidates.map((c) => c.index).sort((a, b) => a - b);
  const given = [...order].sort((a, b) => a - b);
  if (given.length !== expected.length || given.some((index, i) => index !== expected[i]))
    throw new Error(
      `Preference ${preference?.id ?? "(none)"} returned [${order.join(", ")}] for indexes [${expected.join(", ")}]`,
    );
  return order.map((index, position) => ({ index, rank: position + 1, recommended: position < recommend }));
}
