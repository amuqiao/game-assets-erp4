// 不可达时的处理（R19，B2-0010 §3.2）：难度模型胜率没有事前判据（画作能做到多难只有加难之后才知道），准入不判不可达；
// 不可达只在精测后体现为「全部候选都没命中」，这时 fallback 步照出最近候选：跑满全部候选，按挑选规则的排序落件；
// spec_hit = false，说明文案用难度模型的中文名称呼胜率，写目标点、最近候选的精测值与偏易 / 偏难（只有精测有读数的候选
// 可挑，Q10-5）。`ceiling_dock` 只进报告。
// 处理只有这一种，是骨架代码（ADR-0027 §10）；要「拒绝生产」或「自动降档」时，实现第二种并升级为登记表、出关配置可选。

export interface UnreachableInput {
  /** 难度模型的中文名（说明文案用）。 */
  readonly modelTitle: string;
  /** 目标点 t、容差 ε 与难度区间。 */
  readonly target: number;
  readonly tolerance: number;
  readonly interval: readonly [number, number];
  /** 排第一的候选的精测胜率。 */
  readonly nearest: number;
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** 全部候选都没命中时写进报告的说明（命中了就不调）。 */
export function unreachableNote({ modelTitle, target, tolerance, interval, nearest }: UnreachableInput): string {
  const goal = `${modelTitle}胜率目标点 ${target}（区间 [${interval[0]}, ${interval[1]}]，容差 ${tolerance}）`;
  return `全部候选都没命中：${goal}，最近候选精测 ${round3(nearest)}，${nearest > target ? "偏易" : "偏难"}；照出最近候选`;
}
