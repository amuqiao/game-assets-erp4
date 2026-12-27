/** 用途（B2-0003 §4、B2-0005 §6，R89、R90）：这张画、这一关拿来干什么。与审核状态分开，后者只说行不行。 */
export const USAGES = {
  production: "正式制作",
  experiment: "实验",
  benchmark: "竞品对照",
} as const;
export type Usage = keyof typeof USAGES;

/** 各用途的画作能出哪些用途的关卡；第一个是不指定时的默认。 */
const LEVELS_OF: Readonly<Record<Usage, readonly [Usage, ...Usage[]]>> = {
  production: ["production", "experiment"],
  experiment: ["experiment"],
  benchmark: ["benchmark"],
};

/** 关卡的用途：不指定时跟画作走；画作不允许时返回原因。 */
export function levelUsage(
  artwork: Usage,
  requested: Usage | undefined,
): { readonly usage: Usage } | { readonly problem: string } {
  const allowed = LEVELS_OF[artwork];
  const usage = requested ?? allowed[0];
  return allowed.includes(usage)
    ? { usage }
    : { problem: `「${USAGES[artwork]}」的画作只能出「${allowed.map((u) => USAGES[u]).join("」「")}」的关卡` };
}
