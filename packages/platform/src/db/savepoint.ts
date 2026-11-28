// Per-item isolation inside one transaction (ADR-0009 §4, ADR-0016 §2): a batch runs each item in its own SAVEPOINT,
// so a failed item rolls back to it and the others stand.
import type { Tx } from "./tx.ts";
import { stateOf } from "./tx-state.ts";

/** Runs `work` in a savepoint of `tx`: on success it is released, on failure only its writes roll back and the error is rethrown. */
export async function savepoint<T>(tx: Tx, work: () => Promise<T>): Promise<T> {
  const state = stateOf(tx);
  state.savepoints += 1;
  const name = `sp_${state.savepoints}`;
  await state.client.query(`SAVEPOINT ${name}`);
  try {
    const result = await work();
    await state.client.query(`RELEASE SAVEPOINT ${name}`);
    return result;
  } catch (error) {
    await state.client.query(`ROLLBACK TO SAVEPOINT ${name}`);
    throw error;
  }
}

/** One item's outcome in a per-item batch: the value, or the error its savepoint rolled back. */
export type ItemOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown };

/**
 * Runs `work` for each item in order, each in its own savepoint; failures are collected, not thrown, so the caller can
 * answer 207 with one result per item. Database errors that abort the whole transaction still surface on commit.
 */
export async function eachInSavepoint<I, T>(
  tx: Tx,
  items: readonly I[],
  work: (item: I, index: number) => Promise<T>,
): Promise<ItemOutcome<T>[]> {
  const outcomes: ItemOutcome<T>[] = [];
  for (const [index, item] of items.entries()) {
    try {
      outcomes.push({ ok: true, value: await savepoint(tx, () => work(item, index)) });
    } catch (error) {
      outcomes.push({ ok: false, error });
    }
  }
  return outcomes;
}
