// 测试辅助：`texts.generate` 子 Job 的成功结果，以及写画面的替身输出（挑 user 消息里的第一个角色与第一个搭配，写一份合格的画面）。

/** `texts.generate` 成功时的子 Job 结果（ADR-0019 §9）。 */
export const textsResult = (output: unknown) => ({
  text: JSON.stringify(output),
  output,
  model: "fake-schema",
  finish: "COMPLETED",
  usage: { input_tokens: 500, cached_input_tokens: 0, output_tokens: 300, reasoning_tokens: 100 },
});

interface WriteMessage {
  readonly background: "transparent" | "filled";
  readonly characters: readonly { readonly character: string }[];
  readonly pairings: readonly { readonly pairing: string }[];
}

/** 写画面请求的 user 消息（JSON）。 */
export const writeMessageOf = (params: { readonly messages?: unknown }): WriteMessage =>
  JSON.parse((params.messages as { content: string }[] | undefined)?.[1]?.content ?? "null") as WriteMessage;

/** 写画面的替身输出：挑第一个角色与第一个搭配；铺满时其余部分写一句花纹。 */
export function writtenPictureFor(params: { readonly messages?: unknown }) {
  const message = writeMessageOf(params);
  const character = message.characters[0]?.character ?? "";
  const pairing = message.pairings[0]?.pairing ?? "";
  return {
    plan: "subject 12x14; head 6x5; eyes 1x1",
    character,
    pairing,
    title: "茶壶小船",
    story_zh: "小狐狸把茶壶当船划。",
    subject_en: `a ${character} with a ${pairing}`,
    ...(message.background === "filled" ? { scene_en: "big yellow stars on dark blue" } : {}),
  };
}
