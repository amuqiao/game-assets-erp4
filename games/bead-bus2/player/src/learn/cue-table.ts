// cue 映射表的公共类型（B2-0018 §4、§5）：每个 cue 对应一组「槽调用」。表写成 `{ [K in CueKind]: … }`，编译器保证覆盖
// 全部 cue；没有动画（或没有声音）的 cue 显式写 `[]`。条件分支、一对多与延迟用函数表达。
import type { Cue, CueKind } from "../../../src/shared/index.ts";

export type CueTable<R, X> = {
  readonly [K in CueKind]: readonly R[] | ((cue: Cue<K>, ctx: X) => readonly R[]);
};

/** 查表：按 cue 的 kind 取条目并求值。 */
export function resolve<R, X>(table: CueTable<R, X>, cue: Cue, ctx: X): readonly R[] {
  const entry = table[cue.kind] as readonly R[] | ((cue: Cue, ctx: X) => readonly R[]);
  return typeof entry === "function" ? entry(cue, ctx) : entry;
}
