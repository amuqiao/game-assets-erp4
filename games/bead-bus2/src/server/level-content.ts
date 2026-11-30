// 关卡件的内容（B2-0003 §3）：原件字节、`validate_content`（读取器 + 件属性与原件一致）。
import type { AttributeValues } from "@erp4/sdk";
import { type Level, type LevelFacts, levelFacts, levelJson, readLevelText } from "../shared/index.ts";

export const LEVEL_MEDIA_TYPE = "application/json";

const encoder = new TextEncoder();

/** 原件文件：规范 JSON 的 UTF-8 字节。 */
export function levelFile(level: Level): { bytes: Uint8Array; media_type: string } {
  return { bytes: encoder.encode(levelJson(level)), media_type: LEVEL_MEDIA_TYPE };
}

/**
 * 件属性里必须与原件一致的量（B2-0003 §4 ★ 项的子集：v1 关卡产品已声明的那几个；其余 ★ 项随出关编排段扩充产品属性）。
 */
export const LEVEL_FACT_NAMES: readonly (keyof LevelFacts)[] = [
  "width",
  "height",
  "beads",
  "colors",
  "cars",
  "columns",
  "max_seats",
  "mean_seats",
];

/**
 * 内容校验：严格读取（结构、合法性、见证重放，一次报全），再核对件属性与原件一致。`palette` 是全游戏调色板的
 * `#rrggbb`。返回给人看的问题（中文，带字段路径）；空表示通过。
 */
export function validateLevelContent(
  content: Uint8Array,
  attributes: AttributeValues,
  palette: readonly string[],
): string[] {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    return ["内容不是 UTF-8 文本"];
  }
  const read = readLevelText(text, palette);
  if (!read.ok) return read.problems.map((p) => (p.path === "" ? p.message : `${p.path}：${p.message}`));
  const facts = levelFacts(read.level);
  return LEVEL_FACT_NAMES.flatMap((name) =>
    attributes[name] === facts[name] ? [] : [`属性 ${name} 为 ${String(attributes[name])}，原件实际为 ${facts[name]}`],
  );
}
