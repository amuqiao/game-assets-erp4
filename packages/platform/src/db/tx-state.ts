// What a `Tx` stands for. Internal to @erp4/platform: reached from outside only through `connOf`
// (@erp4/platform/connection, restricted by dependency-cruiser) and `savepoint`.
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";
import type { Tx } from "./tx.ts";

/** Drizzle bound to the transaction's connection, without `transaction` (nest with `savepoint`) or `$client`. */
export type TxDatabase = Omit<NodePgDatabase, "transaction" | "$client">;

export interface TxState {
  readonly client: pg.PoolClient;
  readonly db: TxDatabase;
  savepoints: number;
  open: boolean;
}

const states = new WeakMap<Tx, TxState>();

export function bindTx(tx: Tx, state: TxState): void {
  states.set(tx, state);
}

/** The live state of `tx`; throws for a handle that was never opened here or whose transaction has ended. */
export function stateOf(tx: Tx): TxState {
  const state = states.get(tx);
  if (state === undefined) throw new Error("Unknown transaction handle");
  if (!state.open) throw new Error("The transaction has already ended");
  return state;
}
