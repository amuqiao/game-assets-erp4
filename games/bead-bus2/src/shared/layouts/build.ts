// 构造基础关（B2-0007 §2）：调策略，再查统一后置条件——各列非空、S 按 5 车位重放获胜、等待车 ≤ 5（5 车位重放天然
// 满足）。不满足即换子流重试（`STREAMS.layout(候选, j, r)`，r = 1..3），仍失败 → `BEAD_BUS2_BASE_UNBUILDABLE`
// （候选级，`detail` 写哪一步、等待几辆）。
import type { Grid } from "../features/index.ts";
import { DOCKS } from "../limits.ts";
import { Board, type CarSpec } from "../rules/board.ts";
import { coreFor, replay } from "../solver/solve.ts";
import { STREAMS } from "../spec/streams.ts";
import { layoutStrategy } from "./registry.ts";

/** 后置条件不满足时的重试次数。 */
export const LAYOUT_RETRIES = 3;

export const BASE_UNBUILDABLE = "BEAD_BUS2_BASE_UNBUILDABLE";

export type BaseBuild =
  | {
      readonly ok: true;
      readonly layout: string;
      readonly columns: CarSpec[][];
      readonly witness: number[];
      /** 第几次尝试成功（0 = 首次）。 */
      readonly attempt: number;
    }
  | { readonly ok: false; readonly code: typeof BASE_UNBUILDABLE; readonly layout: string; readonly detail: string };

export interface BaseInput {
  readonly layout: string;
  readonly grid: Grid;
  readonly fleet: readonly CarSpec[];
  readonly columns: number;
  /** 候选子流种子（`STREAMS.candidate(root, i)`）。 */
  readonly candidate: bigint;
  /** 起点序号 j。 */
  readonly start: number;
}

export function buildBase(input: BaseInput): BaseBuild {
  const strategy = layoutStrategy(input.layout);
  const failures: string[] = [];
  for (let attempt = 0; attempt <= LAYOUT_RETRIES; attempt++) {
    const rng = STREAMS.layout(input.candidate, input.start, attempt);
    const built = strategy.build({
      grid: input.grid,
      fleet: input.fleet,
      columns: input.columns,
      docks: DOCKS,
      rng,
      perturb: input.start > 0,
    });
    if ("fail" in built) {
      failures.push(built.fail);
      continue;
    }
    const problem = postcondition(input, built.columns, built.witness);
    if (problem !== null) {
      failures.push(problem);
      continue;
    }
    return { ok: true, layout: input.layout, columns: built.columns, witness: built.witness, attempt };
  }
  return {
    ok: false,
    code: BASE_UNBUILDABLE,
    layout: input.layout,
    detail: `排布 ${input.layout} 试了 ${LAYOUT_RETRIES + 1} 次都不满足后置条件：${failures.join("；")}`,
  };
}

/** 统一后置条件；满足为 null。 */
function postcondition(
  input: BaseInput,
  columns: readonly (readonly CarSpec[])[],
  witness: readonly number[],
): string | null {
  if (columns.length !== input.columns) return `列数 ${columns.length} ≠ ${input.columns}`;
  const empty = columns.findIndex((c) => c.length === 0);
  if (empty >= 0) return `第 ${empty + 1} 列没有车（共 ${input.fleet.length} 辆车、${input.columns} 列）`;
  const board = Board.of({ width: input.grid.width, height: input.grid.height, rows: input.grid.rows, columns });
  const r = replay(coreFor(board), witness);
  if (!r.won)
    return r.refusedAt >= 0 ? `见证第 ${r.refusedAt + 1} 步被拒（等待 ${r.peakWaiting} 辆）` : "见证重放未获胜";
  return null;
}
