// 关卡件的内容（B2-0003 §3）：原件字节、`validate_content`（读取器 + 件属性与原件一致）。
import type { AttributeValues } from "@erp4/sdk";
import { type Level, type LevelFacts, levelFacts, levelJson, readLevelText } from "../shared/index.ts";

export const LEVEL_MEDIA_TYPE = "application/json";

const encoder = new TextEncoder();

/** 原件文件：规范 JSON 的 UTF-8 字节。 */
export function levelFile(level: Level): { bytes: Uint8Array; media_type: string } {
  return { bytes: encoder.encode(levelJson(level)), media_type: LEVEL_MEDIA_TYPE };
}

export function hasExactMeasurement(attributes: Readonly<Record<string, unknown>>): boolean {
  const { win_wins: wins, win_games: games, win_rate: rate } = attributes;
  return (
    typeof wins === "number" &&
    typeof games === "number" &&
    Number.isSafeInteger(wins) &&
    Number.isSafeInteger(games) &&
    games > 0 &&
    wins >= 0 &&
    wins <= games &&
    wins / games === rate
  );
}

/** 件属性里必须与原件一致的 ★ 项（B2-0003 §4）：量（含步数）、机制计数、`base_blind`；`mechanisms` 另按列表核对，
 * `teach_ok` 另按「教学构成满足且 `mech_level` 为 teach」核对（R51：叠加机制少放到 1 个的关不算教学关）。 */
export const LEVEL_FACT_NAMES: readonly Exclude<keyof LevelFacts, "mechanisms" | "teach_ok">[] = [
  "size",
  "width",
  "height",
  "beads",
  "colors",
  "cars",
  "steps",
  "columns",
  "mech_freeze",
  "mech_pair",
  "mech_mystery",
  "mech_tunnel",
  "mech_kinds",
  "mech_total",
  "base_blind",
];

/** 件属性与原件推出的 ★ 项不一致之处（中文，一条一句）。 */
export function factMismatches(attributes: AttributeValues, facts: LevelFacts): string[] {
  const problems = LEVEL_FACT_NAMES.flatMap((name) =>
    attributes[name] === facts[name] ? [] : [`属性 ${name} 为 ${String(attributes[name])}，原件实际为 ${facts[name]}`],
  );
  if (facts.size === "custom") problems.push("未登记的画作尺寸");
  if (attributes.teach_structure !== undefined && attributes.teach_structure !== facts.teach_ok)
    problems.push("教学构成与关卡不一致");
  if (attributes.win_wins !== undefined || attributes.win_games !== undefined || attributes.win_rate !== undefined) {
    if (!hasExactMeasurement(attributes)) problems.push("胜局数与测量结果不一致");
  }
  const teachOk = facts.teach_ok && attributes.mech_level === "teach";
  if (attributes.teach_ok !== teachOk)
    problems.push(
      `属性 teach_ok 为 ${String(attributes.teach_ok)}，应为 ${teachOk}（教学构成满足且机制密度为 teach 才为 true）`,
    );
  const listed = attributes.mechanisms;
  const same =
    Array.isArray(listed) &&
    listed.length === facts.mechanisms.length &&
    listed.every((m, i) => m === facts.mechanisms[i]);
  if (!same)
    problems.push(
      `属性 mechanisms 为 ${JSON.stringify(listed ?? null)}，原件实际为 ${JSON.stringify(facts.mechanisms)}`,
    );
  return problems;
}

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
  return factMismatches(attributes, levelFacts(read.level));
}
