// Grading statements run with JIT off. A ladder's plan is costed far above `jit_above_cost` on a product's items, and
// compiling its large CASE (or, before the grading compiler extracted columns, one subplan per group) costs PostgreSQL
// seconds to minutes — more than the evaluation itself (M5 perf: 100 000 items, 50 × 8 × 20 ladder: 2.3 s off,
// 4.7–11 s on). The setting is local to the transaction and restored right after the statement.
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { sql } from "drizzle-orm";

export async function withoutJit<T>(tx: Tx, run: () => Promise<T>): Promise<T> {
  const { db } = connOf(tx);
  const before = await db.execute(sql`SELECT current_setting('jit') AS jit, set_config('jit', 'off', true)`);
  const [row] = before.rows as { jit: string }[];
  if (row === undefined) throw new Error("current_setting('jit') returned no row");
  const result = await run();
  await db.execute(sql`SELECT set_config('jit', ${row.jit}, true)`);
  return result;
}
