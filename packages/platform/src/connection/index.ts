// @erp4/platform/connection: what a `Tx` holds, for module infrastructure/ and packages/jobs only (ADR-0016 §2,
// enforced by dependency-cruiser). Repositories write SQL with `db`; libraries that must join the same transaction
// (DBOS `enqueueInTransaction`) take `client`.
import type pg from "pg";
import type { Tx } from "../db/tx.ts";
import { stateOf, type TxDatabase } from "../db/tx-state.ts";

export type { TxDatabase } from "../db/tx-state.ts";

export interface Connection {
  readonly db: TxDatabase;
  readonly client: pg.ClientBase;
}

/** The Drizzle query builder and the pg client of an open transaction; throws once the transaction has ended. */
export function connOf(tx: Tx): Connection {
  const state = stateOf(tx);
  return { db: state.db, client: state.client };
}

export { type GameResidue, residualGameRows } from "./game-residue.ts";
export { countGameRows, deleteGameRows, type GameRowsTable } from "./game-rows.ts";
export { type PurchaseLedger, purchaseGameData } from "./purchase-game-data.ts";
