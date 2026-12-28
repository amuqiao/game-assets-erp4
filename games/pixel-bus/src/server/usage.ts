/** 用途（B2-0003 §4、B2-0005 §6，R89、R90）：这张画、这一关拿来干什么。与审核状态分开，后者只说行不行。 */
export const USAGES = {
  production: "正式制作",
  experiment: "实验",
  benchmark: "竞品对照",
} as const;
export type Usage = keyof typeof USAGES;

/** 各用途的画作能派生哪些用途的画作和关卡；第一个是不指定时的默认。 */
const LEVELS_OF: Readonly<Record<Usage, readonly [Usage, ...Usage[]]>> = {
  production: ["production", "experiment"],
  experiment: ["experiment"],
  benchmark: ["benchmark"],
};

/** 派生用途：不指定时跟画作走；画作不允许时返回原因。 */
export function derivedUsage(
  artwork: unknown,
  requested: Usage | undefined,
  target: "关卡" | "关卡画作",
): { readonly usage: Usage } | { readonly problem: string } {
  if (typeof artwork !== "string" || !Object.hasOwn(LEVELS_OF, artwork))
    return { problem: "来源画作缺少有效用途，请先登记用途" };
  const source = artwork as Usage;
  const allowed = LEVELS_OF[source];
  const usage = requested ?? allowed[0];
  return allowed.includes(usage)
    ? { usage }
    : { problem: `「${USAGES[source]}」的画作只能生成「${allowed.map((u) => USAGES[u]).join("」「")}」的${target}` };
}

export function levelUsage(artwork: unknown, requested: Usage | undefined) {
  return derivedUsage(artwork, requested, "关卡");
}
