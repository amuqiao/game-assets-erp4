// 评审 · 可读性（B2-0005 §3.12）：准入的候选各提交一个平台子 Job `images.match`，标签是「pixel art of + 画面的
// 英文描述 `subject_en`」加固定的通用干扰题材；真题材排第 1 即「认得出」，否则「存疑」。评审只产出读数（进报告与属性，供调优
// 汇总），不参与准入与挑选；子 Job 失败记为「未测」，不让生图失败。标签只取自英文描述，不取自拼好的提示词：
// 尺子不随提示词模板变化。
import { z } from "@erp4/sdk";

/** 平台的图文匹配子 Job 类型（ADR-0019 §16）。 */
export const IMAGES_MATCH = "images.match";

/** 可读性子 Job 的调用键：`readability_1` …（与候选同序号）。 */
export const readabilityKey = (candidate: number): string => `readability_${candidate}`;

/** 标签前缀（像素画前缀比照片前缀认得准，B2-0005 §3.12）。 */
export const LABEL_PREFIX = "pixel art of ";

/** 23 条通用干扰题材（B2-0005 §3.12 依据里实测用的同一份）：常见物件与场景，各套同一前缀。 */
export const DISTRACTORS = [
  "a red apple",
  "a coffee mug",
  "an umbrella",
  "a bicycle",
  "a car",
  "a cat",
  "a dog",
  "a bird",
  "a fish",
  "a house",
  "a castle",
  "a mountain landscape",
  "a beach",
  "a city skyline",
  "a forest",
  "a flower",
  "a sailboat",
  "an airplane",
  "a train",
  "a bridge",
  "a tree",
  "a cake",
  "a teddy bear",
] as const;

/** 3 个字母以上的词（小写、去掉词尾 s），用来判断干扰项是否撞上画面；cat、dog 这类短词也要认出来（角色卡的主角多是动物）。 */
const contentWords = (text: string): Set<string> =>
  new Set((text.toLowerCase().match(/[a-z]{3,}/g) ?? []).map((w) => w.replace(/s$/, "")));

/**
 * 标签：第一条是真题材，其后是与英文描述没有共同实词的干扰项（保证不重复、不撞画面）。英文描述只能是可打印 ASCII，
 * 由写画面的校验与参数校验保证；这里再查一次，不合法是本游戏的缺陷。
 */
export function readabilityLabels(subjectEn: string): string[] {
  const subject = subjectEn.trim();
  if (!/^[\x20-\x7e]+$/.test(subject)) throw new Error(`subject_en is not printable ASCII: ${subjectEn}`);
  const words = contentWords(subject);
  const distractors = DISTRACTORS.filter((d) => ![...contentWords(d)].some((w) => words.has(w)));
  return [`${LABEL_PREFIX}${subject}`, ...distractors.map((d) => `${LABEL_PREFIX}${d}`)];
}

/** `images.match` 的结果（ADR-0019 §16）：本游戏严格读取，形状不对是平台违约。 */
export const MatchResult = z.strictObject({ model: z.string(), probabilities: z.array(z.number()) });

/** 一张候选的可读性读数：真题材的名次与概率、标签条数、模型。 */
export interface Readability {
  readonly status: "MEASURED";
  readonly rank: number;
  readonly probability: number;
  readonly labels: number;
  readonly model: string;
  /** 概率最高的几条标签（去掉前缀，按概率降序；真题材不在其中时补在末尾），只进报告画图。 */
  readonly top: readonly ScoredLabel[];
}

/** 一条标签与它的概率；`truth` 标出真题材。 */
export interface ScoredLabel {
  readonly label: string;
  readonly probability: number;
  readonly truth: boolean;
}

/** 报告图里画几条最高的标签。 */
export const TOP_LABELS = 5;

/** 没测成：子 Job 的失败码与说明（如本机没有模型），只进报告。 */
export interface ReadabilityUnmeasured {
  readonly status: "UNMEASURED";
  readonly reason: string;
}

export type ReadabilityReading = Readability | ReadabilityUnmeasured;

/** 名次 = 1 + 概率高于真题材（第一条）的标签数；名次 1 即「认得出」。 */
export function readingOf(result: z.output<typeof MatchResult>, labels: readonly string[]): Readability {
  if (result.probabilities.length !== labels.length)
    throw new Error(`images.match returned ${result.probabilities.length} probabilities for ${labels.length} labels`);
  const truth = result.probabilities[0] as number;
  const scored = labels.map((label, i) => ({
    label: label.startsWith(LABEL_PREFIX) ? label.slice(LABEL_PREFIX.length) : label,
    probability: result.probabilities[i] as number,
    truth: i === 0,
  }));
  // 同分时真题材排前（与名次「只数概率更高的」一致），其余按标签原序。
  const ranked = scored
    .map((s, i) => ({ s, i }))
    .sort((a, b) => b.s.probability - a.s.probability || a.i - b.i)
    .map(({ s }) => s);
  const top = ranked.slice(0, TOP_LABELS);
  return {
    status: "MEASURED",
    rank: 1 + result.probabilities.filter((p) => p > truth).length,
    probability: truth,
    labels: labels.length,
    model: result.model,
    top: top.some((s) => s.truth) ? top : [...top, scored[0] as ScoredLabel],
  };
}

export const isReadable = (r: Readability): boolean => r.rank === 1;

/** 属性 `readable` 的取值。 */
export const READABLE_VALUES = [
  { value: "READABLE", title: "认得出" },
  { value: "DOUBTFUL", title: "存疑" },
] as const;
export const readableValue = (r: Readability) => (isReadable(r) ? "READABLE" : "DOUBTFUL");
