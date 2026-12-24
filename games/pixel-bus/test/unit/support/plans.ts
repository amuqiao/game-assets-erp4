// 测试辅助：`texts.generate` 子 Job 的成功结果，以及美术设计的替身输出（像素链路的设计）。
import type { ChildOutcome } from "@erp4/sdk";

/** `texts.generate` 成功时的子 Job 结果（ADR-0019 §9）。 */
export const textsResult = (output: unknown) => ({
  text: JSON.stringify(output),
  output,
  model: "fake-schema",
  finish: "COMPLETED",
  usage: { input_tokens: 500, cached_input_tokens: 0, output_tokens: 300, reasoning_tokens: 100 },
});

/** 像素链路美术设计配置 `pixel` 的一份合格输出。 */
export const PIXEL_DESIGN = {
  title: "狐狸冲浪",
  subject: "a cute fox surfing on a slice of pizza, wearing headphones, big smile",
  background: "a sunny beach with big waves and a yellow sun",
  focus: "fox",
  palette: "deep ink, red orange, sunny yellow and sky blue",
  design_zh: "小狐狸踩着披萨冲浪。",
} as const;

/** 背景将相同创意的主体身份表达为场景主题，保留空景。 */
export const BACKDROP_DESIGN = {
  ...PIXEL_DESIGN,
  background: "a fox themed sunny beach with big waves and a yellow sun",
} as const;

/** 与画幅无关的策划结果，主体必须与抽到的原料保持一致。 */
export const PIXEL_CONCEPT = {
  title: "狐狸冲浪",
  subject: "fox",
  concept: "A cheerful fox surfs on a pizza slice at a sunny beach.",
  action: "surfing",
  props: "a slice of pizza",
  environment: "a sunny beach",
  emotion: "happy",
  summary_zh: "小狐狸踩着披萨冲浪。",
} as const;

export const conceptOk = (subject = "fox"): ChildOutcome => ({
  state: "SUCCEEDED",
  job_id: "job-concept",
  result: textsResult({ ...PIXEL_CONCEPT, subject }),
});

/** 美术设计子 Job 成功，输出给定的设计。 */
export const designOk = (output: unknown = PIXEL_DESIGN): ChildOutcome => ({
  state: "SUCCEEDED",
  job_id: "job-design",
  result: textsResult(output),
});
