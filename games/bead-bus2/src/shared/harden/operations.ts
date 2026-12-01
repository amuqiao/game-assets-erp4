// 加难结构操作 O1–O4（B2-0007 §3、§4，R17）：每个操作给出候选对象（按启发式排序）与「改关卡 + 修补见证」。
//   O1 前移被挡车  选遮挡度高、最深层深的颜色的车，本列内前移 k 位；S 中挪到所越过的第一辆之前。
//   O2 同色跨列    同列里在 S 中相距 ≤ k·K 的两辆同色车，把后一辆挪到别的列（按 S 次序插入）；S 不变。优先让它在新列
//                  里后面跟着被挡颜色的车。
//   O3 诱饵车      选被挡颜色的车，挪到别的列、早于它在 S 中的时刻 k·K 步的露出窗口；S 中挪到新列里前一辆车之后
//                  （没有前一辆则挪到 S 开头）。
//   O4 同列微调    交换同列相邻两车，S 中交换二者次序。
// 修补后各列仍是 S 的子序列；修补的见证能否赢由调用方重放，失败交求解器复核。
// 效应表（B2-0007 §3 `EFFECTS`，先验）：只列规格目标 L2 胜率的预期方向（−1 压低、0 不变）；结构操作没有往易调的，
// 偏难不靠反向操作回调（B2-0007 §6 结束该起点）。致命率、陷阱深度的副作用只在报告里解释，不参与选操作：
//          L2 胜率
//   O1       −1
//   O2       −1
//   O3       −1
//   O4        0
import type { SplitMix64 } from "../random.ts";
import type { Metric } from "../spec/types.ts";
import type { Arrangement } from "./arrangement.ts";

export type OperationKey = "O1" | "O2" | "O3" | "O4";
export const OPERATION_KEYS: readonly OperationKey[] = ["O1", "O2", "O3", "O4"];

export const EFFECTS: { readonly [O in OperationKey]: { readonly [M in Metric]: number } } = {
  O1: { l2_win_rate: -1 },
  O2: { l2_win_rate: -1 },
  O3: { l2_win_rate: -1 },
  O4: { l2_win_rate: 0 },
};

/** 配比先验 `op_mix`（暂定 3 : 2 : 2 : 1，Q7-2）。 */
export const OP_MIX: { readonly [O in OperationKey]: number } = { O1: 3, O2: 2, O3: 2, O4: 1 };

export const SEARCH_STRATEGIES = { priority: "最高分优先", weighted: "正分操作加权抽样" } as const;
export type SearchStrategy = keyof typeof SEARCH_STRATEGIES;

/** 操作的上下文：每色（按颜色键）的遮挡度与最深静态层，列数。 */
export interface OpContext {
  readonly occlusion: ReadonlyMap<string, number>;
  readonly deepest: ReadonlyMap<string, number>;
  readonly columns: number;
}

/** 一个候选操作对象：`key` 进禁忌表（操作, 车, 位置），`apply` 返回修补后的排布。 */
export interface Move {
  readonly op: OperationKey;
  readonly key: string;
  /** 报告用的对象描述（开局位置「列-序号」）。 */
  readonly target: string;
  apply(arr: Arrangement, k: number): Arrangement;
}

export interface ScoredOperation {
  readonly op: OperationKey;
  readonly score: number;
  readonly k: number;
  readonly moves: readonly Move[];
}

/** 输入只包含有可用对象的操作，默认分支保留原有随机数消耗。 */
export function selectOperation(
  scored: readonly ScoredOperation[],
  strategy: SearchStrategy,
  rng: SplitMix64,
): ScoredOperation | null {
  if (scored.length === 0) return null;
  if (strategy === "weighted") {
    const positive = scored.filter((s) => s.score > 0);
    if (positive.length > 1) {
      let ticket = rng.below(positive.reduce((sum, s) => sum + OP_MIX[s.op], 0));
      for (const s of positive) {
        ticket -= OP_MIX[s.op];
        if (ticket < 0) return s;
      }
      throw new Error("search strategy: operation weights did not select an operation");
    }
  }
  const top = Math.max(...scored.map((s) => s.score));
  const tied = scored.filter((s) => s.score === top);
  return (tied.length === 1 ? tied[0] : tied[rng.below(tied.length)]) as ScoredOperation;
}

const occ = (ctx: OpContext, arr: Arrangement, car: number): number =>
  ctx.occlusion.get((arr.cars[car] as { color: string }).color) ?? 0;
const deep = (ctx: OpContext, arr: Arrangement, car: number): number =>
  ctx.deepest.get((arr.cars[car] as { color: string }).color) ?? 0;

/** 操作在步长 k 下的候选对象，按启发式排好（调用方去掉禁忌、取前 3、由种子挑一个）。 */
export function candidates(op: OperationKey, arr: Arrangement, ctx: OpContext, k: number): Move[] {
  switch (op) {
    case "O1":
      return frontMoves(arr, ctx);
    case "O2":
      return splitMoves(arr, ctx, k);
    case "O3":
      return decoyMoves(arr, ctx);
    case "O4":
      return swapMoves(arr, ctx);
  }
}

function frontMoves(arr: Arrangement, ctx: OpContext): Move[] {
  const out: { move: Move; o: number; d: number; col: number; p: number }[] = [];
  arr.cols.forEach((column, col) => {
    column.forEach((car, p) => {
      if (p === 0) return;
      out.push({
        move: {
          op: "O1",
          key: `O1:${car}:${col}-${p}`,
          target: `${col}-${p}`,
          apply(a, k) {
            const next = a.clone();
            const c = next.cols[col] as number[];
            const at = c.indexOf(car);
            const to = Math.max(0, at - k);
            const jumped = c.slice(to, at);
            c.splice(at, 1);
            c.splice(to, 0, car);
            const first = Math.min(...jumped.map((j) => next.order.indexOf(j)));
            next.order.splice(next.order.indexOf(car), 1);
            next.order.splice(first, 0, car);
            return next;
          },
        },
        o: occ(ctx, arr, car),
        d: deep(ctx, arr, car),
        col,
        p,
      });
    });
  });
  return out.sort((a, b) => b.o - a.o || b.d - a.d || a.col - b.col || a.p - b.p).map((x) => x.move);
}

/** 把车插进第 `col` 列，位置保持该列是 S 的子序列。 */
function insertByOrder(arr: Arrangement, col: number, car: number): void {
  const c = arr.cols[col] as number[];
  const at = arr.order.indexOf(car);
  let q = 0;
  while (q < c.length && arr.order.indexOf(c[q] as number) < at) q++;
  c.splice(q, 0, car);
}

function splitMoves(arr: Arrangement, ctx: OpContext, k: number): Move[] {
  const out: { move: Move; follower: number; dist: number; y: number; to: number }[] = [];
  arr.cols.forEach((column, col) => {
    if (column.length < 2) return;
    for (let a = 0; a < column.length; a++)
      for (let b = a + 1; b < column.length; b++) {
        const x = column[a] as number;
        const y = column[b] as number;
        if ((arr.cars[x] as { color: string }).color !== (arr.cars[y] as { color: string }).color) continue;
        const dist = arr.order.indexOf(y) - arr.order.indexOf(x);
        if (dist > k * ctx.columns) continue;
        for (let to = 0; to < arr.cols.length; to++) {
          if (to === col) continue;
          const yAt = arr.order.indexOf(y);
          const follower = (arr.cols[to] as number[]).find((c) => arr.order.indexOf(c) > yAt);
          out.push({
            move: {
              op: "O2",
              key: `O2:${y}:${to}`,
              target: `${col}-${b}`,
              apply(arrIn) {
                const next = arrIn.clone();
                const src = next.cols[next.columnOf(y)] as number[];
                src.splice(src.indexOf(y), 1);
                insertByOrder(next, to, y);
                return next;
              },
            },
            follower: follower === undefined ? 0 : occ(ctx, arr, follower),
            dist,
            y,
            to,
          });
        }
      }
  });
  return out.sort((a, b) => b.follower - a.follower || a.dist - b.dist || a.y - b.y || a.to - b.to).map((x) => x.move);
}

function decoyMoves(arr: Arrangement, ctx: OpContext): Move[] {
  const out: { move: Move; o: number; seats: number; z: number; to: number }[] = [];
  arr.cols.forEach((column, col) => {
    if (column.length < 2) return;
    column.forEach((z, p) => {
      const o = occ(ctx, arr, z);
      if (o === 0 || arr.order.indexOf(z) === 0) return;
      for (let to = 0; to < arr.cols.length; to++) {
        if (to === col) continue;
        out.push({
          move: {
            op: "O3",
            key: `O3:${z}:${to}`,
            target: `${col}-${p}`,
            apply(arrIn, k) {
              const next = arrIn.clone();
              const src = next.cols[next.columnOf(z)] as number[];
              const i = next.order.indexOf(z);
              const t = Math.max(0, i - k * ctx.columns);
              src.splice(src.indexOf(z), 1);
              const dst = next.cols[to] as number[];
              let q = 0;
              while (q < dst.length && next.order.indexOf(dst[q] as number) < t) q++;
              const pred = q > 0 ? (dst[q - 1] as number) : -1;
              dst.splice(q, 0, z);
              next.order.splice(i, 1);
              next.order.splice(pred < 0 ? 0 : next.order.indexOf(pred) + 1, 0, z);
              return next;
            },
          },
          o,
          seats: (arr.cars[z] as { seats: number }).seats,
          z,
          to,
        });
      }
    });
  });
  return out.sort((a, b) => b.o - a.o || b.seats - a.seats || a.z - b.z || a.to - b.to).map((x) => x.move);
}

function swapMoves(arr: Arrangement, ctx: OpContext): Move[] {
  const out: { move: Move; gain: number; col: number; p: number }[] = [];
  arr.cols.forEach((column, col) => {
    for (let p = 0; p + 1 < column.length; p++) {
      const a = column[p] as number;
      const b = column[p + 1] as number;
      if ((arr.cars[a] as { color: string }).color === (arr.cars[b] as { color: string }).color) continue;
      out.push({
        move: {
          op: "O4",
          key: `O4:${a}:${b}`,
          target: `${col}-${p}`,
          apply(arrIn) {
            const next = arrIn.clone();
            const c = next.cols[next.columnOf(a)] as number[];
            const ia = c.indexOf(a);
            const ib = c.indexOf(b);
            c[ia] = b;
            c[ib] = a;
            const oa = next.order.indexOf(a);
            const ob = next.order.indexOf(b);
            next.order[oa] = b;
            next.order[ob] = a;
            return next;
          },
        },
        gain: occ(ctx, arr, b) - occ(ctx, arr, a),
        col,
        p,
      });
    }
  });
  return out.sort((x, y) => y.gain - x.gain || x.col - y.col || x.p - y.p).map((x) => x.move);
}
