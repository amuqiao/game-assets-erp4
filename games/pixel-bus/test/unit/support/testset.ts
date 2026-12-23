// 冻结测试集画作（test/fixtures/testset-v2、testset-v3）读给出关链路：画作的色数按「当前」预设的颜色区间放进来——
// 与外部导入一样，用生产的 `mergeToN` 同时消除近似色和超限颜色。冻结原图不改写。
// 低于下限无法补色，直接报错：那是测试集本身该换图。
import { readFileSync } from "node:fs";
import { artworkPng, mergeToN, readArtworkPng } from "../../../src/server/index.ts";
import { beadCounts, sizeOf } from "../../../src/shared/index.ts";

export const TESTSET_V3 = new URL("../../fixtures/testset-v3/", import.meta.url);

/** 一张测试集 PNG，色数落在当前预设区间内（原样或合并后的字节）。 */
export function admissiblePng(file: string, dir: URL = TESTSET_V3): Uint8Array {
  const bytes = new Uint8Array(readFileSync(new URL(file, dir)));
  const read = readArtworkPng(bytes);
  if ("problems" in read) throw new Error(`${file}: ${read.problems.join("; ")}`);
  const preset = sizeOf(read.grid.width, read.grid.height);
  if (preset === null) throw new Error(`${file}: not a preset size`);
  const colors = Object.keys(beadCounts(read.grid.rows)).length;
  if (colors < preset.colors.min)
    throw new Error(`${file}: ${colors} colors, below the ${preset.key} minimum ${preset.colors.min}`);
  const merged = mergeToN(read.grid, preset.colors.max);
  return merged.steps.length === 0 ? bytes : artworkPng(merged.grid);
}
