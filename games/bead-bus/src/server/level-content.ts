// Server side of the level and theme contents: JSON bytes, `validate_content`, and what a level's attributes are.
import { type LevelStats, levelJson, parseLevel, type TestLevel } from "../shared/index.ts";
import { JSON_MEDIA_TYPE } from "./artwork.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export function jsonFile(text: string): { bytes: Uint8Array; media_type: string } {
  return { bytes: encoder.encode(text), media_type: JSON_MEDIA_TYPE };
}

export function levelFile(level: TestLevel): { bytes: Uint8Array; media_type: string } {
  return jsonFile(levelJson(level));
}

type Values = Readonly<Record<string, unknown>>;

/** Parses level bytes with the shared reader (witness checked); problems when it is not a solvable level. */
export function readLevel(content: Uint8Array): ReturnType<typeof parseLevel> {
  let value: unknown;
  try {
    value = JSON.parse(decoder.decode(content));
  } catch {
    return { ok: false, problems: ["内容不是有效的 JSON"] };
  }
  return parseLevel(value);
}

/** The facts of a level that its MEASURED attributes must equal. */
export function measuredFacts(level: TestLevel, stats: LevelStats): Record<string, number> {
  return {
    width: level.width,
    height: level.height,
    colors: new Set(level.grid.join("").replaceAll(".", "")).size,
    cars: stats.cars,
    columns: level.columns.length,
    beads: stats.beads,
    seed: level.seed,
    ticks: stats.ticks,
    peak_dock: stats.peakDock,
  };
}

export function validateLevelContent(content: Uint8Array, attributes: Values): readonly string[] {
  const parsed = readLevel(content);
  if (!parsed.ok) return parsed.problems;
  const { level, outcome } = parsed;
  const cars = level.columns.flat().length;
  const facts = measuredFacts(level, {
    ticks: outcome.ticks,
    peakDock: outcome.peakDock,
    cars,
    beads: level.grid.join("").replaceAll(".", "").length,
  });
  return Object.entries(facts).flatMap(([name, value]) =>
    attributes[name] === value ? [] : [`属性 ${name} 为 ${String(attributes[name])}，关卡实际为 ${value}`],
  );
}

export function themeFile(theme: string, themeEn: string): { bytes: Uint8Array; media_type: string } {
  return jsonFile(JSON.stringify({ theme, theme_en: themeEn }));
}

export function validateThemeContent(content: Uint8Array, attributes: Values): readonly string[] {
  let value: unknown;
  try {
    value = JSON.parse(decoder.decode(content));
  } catch {
    return ["内容不是有效的 JSON"];
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return ["内容不是对象"];
  const record = value as Record<string, unknown>;
  const problems = Object.keys(record)
    .filter((key) => key !== "theme" && key !== "theme_en")
    .map((key) => `未知字段 ${key}`);
  for (const key of ["theme", "theme_en"]) if (record[key] !== attributes[key]) problems.push(`${key} 与属性不一致`);
  return problems;
}
