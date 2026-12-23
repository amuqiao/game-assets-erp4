// 测试辅助：`texts.generate` 子 Job 的成功结果，以及写故事的替身输出（像素链路的故事）。
import type { ChildOutcome } from "@erp4/sdk";

/** `texts.generate` 成功时的子 Job 结果（ADR-0019 §9）。 */
export const textsResult = (output: unknown) => ({
  text: JSON.stringify(output),
  output,
  model: "fake-schema",
  finish: "COMPLETED",
  usage: { input_tokens: 500, cached_input_tokens: 0, output_tokens: 300, reasoning_tokens: 100 },
});

/** 像素链路写故事配置 `pixel` 的一份合格输出。 */
export const PIXEL_STORY = {
  title: "狐狸冲浪",
  subject: "a cute fox surfing on a slice of pizza, wearing headphones, big smile",
  background: "a sunny beach with big waves and a yellow sun",
  story_zh: "小狐狸踩着披萨冲浪。",
} as const;

/** 写故事子 Job 成功，输出给定的故事。 */
export const storyOk = (output: unknown = PIXEL_STORY): ChildOutcome => ({
  state: "SUCCEEDED",
  job_id: "job-story",
  result: textsResult(output),
});
