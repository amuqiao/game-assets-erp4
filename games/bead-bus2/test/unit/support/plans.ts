// 测试辅助：`texts.generate` 子 Job 的成功结果，以及写故事的替身输出（像素链路的故事、`art_generate` 的画面）。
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

/** 写画面请求的 user 消息（`illustration` 的模板：一行一个「键: 值」，词另起若干行）。 */
export const writeMessageOf = (params: { readonly messages?: unknown }) => {
  const user = (params.messages as { content: string }[] | undefined)?.[1]?.content ?? "";
  const system = (params.messages as { content: string }[] | undefined)?.[0]?.content ?? "";
  const text = `${system}\n${user}`;
  const subject = /subject · subject: (.+)/.exec(text)?.[1] ?? "";
  return { background: /background: (transparent|filled)/.exec(text)?.[1] ?? "", subject };
};

/** 写画面的替身输出：主体写卡上的题材；铺满时其余部分写一句花纹，透明时为空串。 */
export function writtenPictureFor(params: { readonly messages?: unknown }) {
  const message = writeMessageOf(params);
  return {
    plan: "subject 12x14; head 6x5; eyes 1x1",
    title: "茶壶小船",
    story_zh: "小狐狸把茶壶当船划。",
    subject_en: `a ${message.subject} rowing a teapot boat`,
    scene_en: message.background === "filled" ? "big yellow stars on dark blue" : "",
  };
}
