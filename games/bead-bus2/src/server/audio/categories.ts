// 音频分类（ERP4 ADR-0042 §4）：音效与音乐的 `category` 取值写在 `data/audio-categories.json`（照 UCS 的 Category 一级名，
// 只列本游戏槽表与 gaa 来源能覆盖的类，出处见文件的 `note`）；读不合格时在游戏装配时即抛出，消息列出全部问题。
import { readFileSync } from "node:fs";
import { z } from "@erp4/sdk";

const CATEGORY_KEY = /^[a-z][a-z0-9_]{0,31}$/;

const Category = z.strictObject({
  key: z.string().regex(CATEGORY_KEY),
  title: z.string().min(1),
  ucs: z.string().min(1),
  covers: z.string().min(1),
});
export type AudioCategory = z.output<typeof Category>;

const Categories = z.strictObject({ note: z.string(), categories: z.array(Category).min(1) });

export function readAudioCategories(value: unknown): readonly AudioCategory[] {
  const parsed = Categories.safeParse(value);
  if (!parsed.success) throw new Error(`audio categories are invalid: ${z.prettifyError(parsed.error)}`);
  const keys = parsed.data.categories.map((c) => c.key);
  if (new Set(keys).size !== keys.length) throw new Error("audio categories are invalid: duplicate key");
  return parsed.data.categories;
}

export const AUDIO_CATEGORIES: readonly AudioCategory[] = readAudioCategories(
  JSON.parse(readFileSync(new URL("../data/audio-categories.json", import.meta.url), "utf8")),
);

/** 分类键（供参数枚举，装配时即定）。 */
export const AUDIO_CATEGORY_KEYS = AUDIO_CATEGORIES.map((c) => c.key) as [string, ...string[]];
