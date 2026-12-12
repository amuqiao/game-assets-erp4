// 风格类产品的原件（ADR-0042 §1、§3）：参考图是 PNG（宽高由服务端从 IHDR 量出），画风是一份 JSON
// （`application/vnd.erp4.style+json`：描述、禁止事项、提示词前缀）。原件的写法与读法只在这里。
import type { AttributeValues } from "@erp4/sdk";
import { z } from "@erp4/sdk";
import { decodePng, PngError } from "@erp4/sdk/png";

export const STYLE_MEDIA_TYPE = "application/vnd.erp4.style+json";

/** 每一段说明的长度上限（字符）：一段提示词前缀放得进生图提示词（上限 4000）。 */
export const STYLE_TEXT_MAX = 1000;

const text = (title: string) => z.string().max(STYLE_TEXT_MAX).meta({ title });

/** 画风原件：三段自由文本；生产时提示词前缀放在最前、禁止事项放在最后（ADR-0042 §3）。 */
export const StyleContent = z.strictObject({
  description: text("描述"),
  forbidden: text("禁止事项"),
  prompt_prefix: text("提示词前缀"),
});
export type StyleContent = z.output<typeof StyleContent>;

/** 原件按字段展示时的标题（产品声明 `media.fields`，工作台不显示 JSON 原文，ADR-0042 §12）。 */
export const STYLE_FIELDS = [
  { key: "description", title: "描述" },
  { key: "forbidden", title: "禁止事项" },
  { key: "prompt_prefix", title: "提示词前缀" },
] as const;

export function encodeStyle(content: StyleContent): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(StyleContent.parse(content)));
}

export function decodeStyle(bytes: Uint8Array): StyleContent {
  return StyleContent.parse(JSON.parse(new TextDecoder().decode(bytes)));
}

export function validateStyleContent(bytes: Uint8Array): string[] {
  try {
    decodeStyle(bytes);
    return [];
  } catch (error) {
    return [`画风原件不合格：${error instanceof Error ? error.message : String(error)}`];
  }
}

/** 参考图须是能解码的 PNG（宽高各 1–2048，`PNG_LIMITS`）。 */
export function validateReferenceImage(bytes: Uint8Array): string[] {
  try {
    decodePng(bytes);
    return [];
  } catch (error) {
    if (error instanceof PngError) return [`不是可用的 PNG：${error.message}`];
    throw error;
  }
}

/** 宽高读 IHDR（校验已先解码过整张图）。 */
export function measureReferenceImage(bytes: Uint8Array): AttributeValues {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** 生图提示词：前缀 + 本次的画面 + 禁止事项（画风缺省时就是画面本身）。 */
export function styledPrompt(style: StyleContent | null, prompt: string): string {
  if (style === null) return prompt;
  return [style.prompt_prefix, prompt, style.forbidden === "" ? "" : `Avoid: ${style.forbidden}`]
    .filter((part) => part !== "")
    .join("\n\n");
}
