// 写故事与拼提示词（B2-0005 §1.4、§1.5）：卡上的词交给低推理文本模型串成一个小故事、按配置的字段写出；代码校验长度与
// 字符，再按模板单遍填空拼出生图提示词。模板只有 `{{名字}}` 一种语法，替换进去的值不再扫描。
import { z } from "@erp4/sdk";
import { type CardData, type ImageKey, placeholders, type Story } from "./data.ts";
import type { Card } from "./draw.ts";

/** `texts.generate` 的参数（ADR-0019 §9）里本游戏用到的部分（游戏只按类型名提交子 Job，自己写一份形状）。 */
export interface TextsGenerateRequest {
  readonly messages: readonly { readonly role: "system" | "user"; readonly content: string }[];
  readonly output:
    | { readonly kind: "TEXT" }
    | { readonly kind: "JSON"; readonly name: string; readonly schema: Readonly<Record<string, unknown>> };
  readonly max_output_tokens: number;
  readonly reasoning_effort?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
}

/** 生图提示词的长度上限（`images.generate` 收 4 000）。 */
export const PROMPT_MAX = 3_800;

/** 单遍填空：每个 `{{名字}}` 换成值，值里的花括号不再展开；没有值的名字是代码错误。 */
export function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{\{([^{}]*)\}\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`template needs {{${name}}} but no value is given`);
    return value;
  });
}

/** 画面禁令写进模板的样子：逗号连接，没有时是 `none`。 */
export const bansText = (bans: readonly string[]) => (bans.length === 0 ? "none" : bans.join(", "));

const storyOf = (data: CardData, key: string): Story => {
  const story = data.stories.get(key);
  if (story === undefined) throw new Error(`unknown story ${key}`);
  return story;
};

/** 交给模型的词：一行一个「级 · 签: 词」，按卡的顺序；值为空的签与故事没要的签不列。 */
export function wordsText(story: Story, card: Card): string {
  return card
    .filter((e) => e.value !== null && (story.slots === null || story.slots.includes(e.slot)))
    .map((e) => `${e.tier} · ${e.slot}: ${e.value}`)
    .join("\n");
}

const outputSchema = (story: Story) =>
  z.strictObject(Object.fromEntries(story.fields.map((f) => [f.key, z.string().describe(f.description)])));

/** 写故事变量：画面宽高、构图、补充要求（没给是空串）；`colors` 只给 `illustration`。 */
export interface StoryVariables {
  readonly width: number;
  readonly height: number;
  readonly composition: "transparent" | "filled";
  readonly brief: string | null;
  readonly colors?: number;
}

/** `texts.generate` 的参数：JSON 输出，schema 只有必填字符串（strict 不支持 maxLength，长度事后校验）。 */
export function storyRequest(data: CardData, key: string, card: Card, vars: StoryVariables): TextsGenerateRequest {
  const story = storyOf(data, key);
  const values: Record<string, string> = {
    words: wordsText(story, card),
    width: String(vars.width),
    height: String(vars.height),
    composition: vars.composition,
    brief: vars.brief ?? "",
    bans: bansText(data.bans),
    ...(vars.colors === undefined ? {} : { colors: String(vars.colors) }),
  };
  const { $schema: _dialect, ...schema } = z.toJSONSchema(outputSchema(story)) as Record<string, unknown>;
  return {
    messages: [
      { role: "system", content: fill(story.system, values) },
      { role: "user", content: fill(story.user, values) },
    ],
    output: { kind: "JSON", name: `bead_story_${key}`, schema },
    max_output_tokens: story.max_output_tokens,
    reasoning_effort: story.reasoning,
  };
}

const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;

/** 校验模型写的故事：结构、去首尾空白后非空（`empty_ok` 除外）且不超过 `max`、`ascii` 的只用可打印 ASCII。不修正重写。 */
export function checkStory(
  data: CardData,
  key: string,
  output: unknown,
): { readonly ok: true; readonly fields: Record<string, string> } | { readonly ok: false; readonly reasons: string[] } {
  const story = storyOf(data, key);
  const parsed = outputSchema(story).safeParse(output);
  if (!parsed.success)
    return {
      ok: false,
      reasons: parsed.error.issues.map((i) => `结构不合：${i.path.map(String).join(".") || "(根)"}：${i.message}`),
    };
  const fields: Record<string, string> = {};
  const reasons: string[] = [];
  for (const f of story.fields) {
    const value = String(parsed.data[f.key]).trim();
    if (value.length === 0 && f.empty_ok !== true) reasons.push(`${f.key} 是空的`);
    if (value.length > f.max) reasons.push(`${f.key} ${value.length} 个字符，须 ≤ ${f.max} 个`);
    if (f.ascii && value.length > 0 && !PRINTABLE_ASCII.test(value)) reasons.push(`${f.key} 只能用英文字符`);
    fields[f.key] = value;
  }
  return reasons.length > 0 ? { ok: false, reasons } : { ok: true, fields };
}

/** 生图提示词：模板填故事字段、片段与代码给的变量（颜色数、禁令、网格句）。 */
export function imagePrompt(
  data: CardData,
  image: ImageKey,
  story: Readonly<Record<string, string>>,
  vars: { readonly colors: number; readonly grid: string },
): string {
  const prompt = fill(data.images[image].template, {
    ...story,
    ...data.fragments,
    colors: String(vars.colors),
    bans: bansText(data.bans),
    grid: vars.grid,
  });
  if (prompt.length > PROMPT_MAX) throw new Error(`image prompt is ${prompt.length} characters, over ${PROMPT_MAX}`);
  return prompt;
}

/** 模板的最长可能长度：静态文字 + 每个名字的最长值（故事字段按 `max`）。 */
export function templateMaxLength(
  data: CardData,
  image: ImageKey,
  variableMax: Readonly<Record<"colors" | "grid", number>>,
): number {
  const config = data.images[image];
  const story = storyOf(data, config.story);
  const maxOf = (name: string): number => {
    const field = story.fields.find((f) => f.key === name);
    if (field !== undefined) return field.max;
    if (name in data.fragments) return (data.fragments[name] as string).length;
    if (name === "bans") return bansText(data.promptBans.map((b) => b.en)).length;
    return variableMax[name as "colors" | "grid"];
  };
  const names = placeholders(config.template);
  const fixed = config.template.replace(/\{\{[^{}]*\}\}/g, "").length;
  return fixed + names.reduce((sum, n) => sum + maxOf(n), 0);
}
