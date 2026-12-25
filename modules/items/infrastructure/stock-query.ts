// The stock read of a schedule's condition (ADR-0017 §2, R4): one statement over the product's ladder row and its items
// not deleted — the count (exactly the grade when given) and whether any is PENDING. Judging what the facts mean is the
// application's (`stock.ts`).
import { connOf } from "@erp4/platform/connection";
import type { StockReader } from "../application/ports.ts";

export function stockQuery(): StockReader {
  return {
    async read(tx, gameId, productId, grade, reviewRequired = false) {
      const result = await connOf(tx).client.query<{
        grades: { id: string }[] | null;
        invalid: boolean | null;
        stock: number;
        pending: boolean;
      }>(
        `SELECT l.grades, l.invalid,
           (SELECT count(*)::int FROM items.items i
             WHERE i.game_id = $1 AND i.product_id = $2 AND i.deleted_at IS NULL
               AND ($3::text IS NULL OR i.grade = $3) AND (NOT $4::boolean OR i.review_status = 'APPROVED')) AS stock,
           EXISTS (SELECT 1 FROM items.items i
             WHERE i.game_id = $1 AND i.product_id = $2 AND i.deleted_at IS NULL AND i.grade = 'PENDING' AND (NOT $4::boolean OR i.review_status = 'APPROVED')) AS pending
         FROM (SELECT 1) one LEFT JOIN items.grade_ladders l ON l.game_id = $1 AND l.product_id = $2`,
        [gameId, productId, grade ?? null, reviewRequired],
      );
      const [row] = result.rows;
      if (row === undefined) throw new Error("The stock read returned no row");
      return {
        grades: row.grades === null ? null : row.grades.map((g) => g.id),
        invalid: row.invalid === true,
        stock: row.stock,
        pending: row.pending,
      };
    },
  };
}
