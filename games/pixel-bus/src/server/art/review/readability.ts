// 评审 · 可读性（B2-0005 §3.12）：落成画作前提交一个可选的平台子 Job `images.match`（本机 CLIP，免费），标签是
// 「pixel art of + 题材」加固定的通用干扰题材；真题材排第 1 即「认得出」，否则「存疑」。评审只产出读数（进报告与属性
// `readable`，供调优汇总），不参与准入与挑选；子 Job 失败或题材不是可打印 ASCII 记为「未测」，不让出画失败。
import { type OrchestrationContext, type ReportBlock, z } from "@erp4/sdk";
import { artworkPng } from "../artwork-file.ts";
import type { Grid } from "../image.ts";
import { type ConclusionRow, step } from "../report-parts.ts";

/** 平台的图文匹配子 Job 类型（ADR-0019 §16）。 */
export const IMAGES_MATCH = "images.match";

/** 可读性子 Job 的调用键。 */
export const READABILITY_KEY = "readability";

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
 * 标签：第一条是真题材，其后是与题材没有共同实词的干扰项（保证不重复、不撞画面）。题材不是可打印 ASCII（如手写的中文签）
 * 时没有标签（null），评审记为未测。
 */
export function readabilityLabels(subject: string): string[] | null {
  const trimmed = subject.trim();
  if (!/^[\x20-\x7e]+$/.test(trimmed)) return null;
  const words = contentWords(trimmed);
  const distractors = DISTRACTORS.filter((d) => ![...contentWords(d)].some((w) => words.has(w)));
  return [`${LABEL_PREFIX}${trimmed}`, ...distractors.map((d) => `${LABEL_PREFIX}${d}`)];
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

/**
 * 量一张画的可读性：提交可选的 `images.match` 子 Job（网格 PNG + 标签）并等它结束。子 Job 失败（如本机没有模型）或没有
 * 标签时返回「未测」，写明原因。
 */
export async function measureReadability(
  ctx: Pick<OrchestrationContext<unknown>, "submitChild" | "awaitChildren">,
  subject: string,
  grid: Grid,
): Promise<ReadabilityReading> {
  if (subject.length > 160) return { status: "UNMEASURED", reason: "主体描述过长，请用题材签指定简短的英文名称" };
  const labels = readabilityLabels(subject);
  if (labels === null) return { status: "UNMEASURED", reason: `题材「${subject}」不是英文，没有标签` };
  if (labels.length < 2) return { status: "UNMEASURED", reason: "没有可对照的干扰题材" };
  const image = Buffer.from(artworkPng(grid)).toString("base64");
  await ctx.submitChild(READABILITY_KEY, IMAGES_MATCH, { image, labels }, { required: false });
  const child = (await ctx.awaitChildren([READABILITY_KEY])).children[READABILITY_KEY];
  if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${READABILITY_KEY}`);
  return child.state === "SUCCEEDED"
    ? readingOf(MatchResult.parse(child.result), labels)
    : { status: "UNMEASURED", reason: `图文匹配失败（${child.code}）` };
}

/** 属性：测得才写 `readable`，没测成不写。 */
export const readableAttribute = (reading: ReadabilityReading): Record<string, string> =>
  reading.status === "MEASURED" ? { readable: readableValue(reading) } : {};

/** 报告块：结论一句 + 概率最高的几条标签。 */
/** 结论里的一行：只记录，判定写读数（认得出 / 存疑），没测成写「—」。 */
export function readabilityRow(subject: string, reading: ReadabilityReading): ConclusionRow {
  if (reading.status === "UNMEASURED")
    return { item: "可读性", requirement: "只记录", measured: `未测：${reading.reason}`, verdict: "—" };
  return {
    item: "可读性",
    requirement: "只记录：题材在通用题材里排第 1 为认得出",
    measured: `「${subject}」排第 ${reading.rank} / ${reading.labels}`,
    verdict: isReadable(reading) ? "认得出" : "存疑",
  };
}

/** 评审这一步：概率最高的几条标签与模型（没测成写原因）。 */
export function readabilityStep(subject: string, reading: ReadabilityReading): ReportBlock {
  if (reading.status === "UNMEASURED") return step("可读性评审", "未测", [{ kind: "LIST", entries: [reading.reason] }]);
  return step(
    "可读性评审",
    `${isReadable(reading) ? "认得出" : "存疑"}：「${subject}」排第 ${reading.rank} / ${reading.labels}`,
    [
      {
        kind: "TABLE",
        title: "概率最高的标签",
        columns: [
          { key: "label", label: "标签" },
          { key: "probability", label: "概率" },
        ],
        rows: reading.top.map((t) => ({
          label: t.truth ? `${t.label}（真题材）` : t.label,
          probability: Math.round(t.probability * 1000) / 1000,
        })),
      },
      { kind: "LIST", title: "图文匹配模型", entries: [reading.model] },
    ],
  );
}
