// 画作件的原件（B2-0005 §6）：PNG，一像素一珠；空格完全透明，其余像素是调色板颜色、完全不透明。写出、读回与
// `validate_content`：只核对规范 PNG（调色板色、预设尺寸、透明规则）与属性一致，不再按目标准入（画作只存一份原件，
// 出关时按 N 现算合并，R28）。
import type { AttributeValues } from "@erp4/sdk";
import { decodePng, encodePng, PngError } from "@erp4/sdk/png";
import { EMPTY_CELL, PALETTE, paletteColor } from "../../shared/core/palette.ts";
import { artworkFeatures, OCCLUSION_SCALE, structureReadings } from "../../shared/features/index.ts";
import type { Usage } from "../usage.ts";
import { accentColors, admissionChecks, failedChecks, gridStats } from "./admission.ts";
import type { Grid } from "./image.ts";
import { assessPicture, CHOICE_KEYS, type PictureAssessment } from "./picture/index.ts";
import { referenceDistances } from "./reference.ts";
import { ART_SIZES, type ArtSize, withTransparent } from "./sizes.ts";
import { textureOf } from "./texture.ts";

export const PNG_MEDIA_TYPE = "image/png";

/** 画作 PNG：调色板色不透明，空格全透明；同一网格同样的字节。 */
export function artworkPng(grid: Grid): Uint8Array {
  const data = new Uint8Array(grid.width * grid.height * 4);
  grid.rows.forEach((row, y) => {
    [...row].forEach((cell, x) => {
      if (cell === EMPTY_CELL) return;
      const [r, g, b] = paletteColor(cell).rgb;
      data.set([r, g, b, 255], (y * grid.width + x) * 4);
    });
  });
  return encodePng({ width: grid.width, height: grid.height, data });
}

const byRgb = new Map(PALETTE.map((c) => [(c.rgb[0] << 16) | (c.rgb[1] << 8) | c.rgb[2], c.key]));
const SHOWN = 3;

/** 读回画作 PNG 的网格，或它不是画作的原因（坏文件是原因，不抛错）。 */
export function readArtworkPng(bytes: Uint8Array): { grid: Grid } | { problems: string[] } {
  let image: ReturnType<typeof decodePng>;
  try {
    image = decodePng(bytes);
  } catch (error) {
    if (error instanceof PngError) return { problems: [`PNG 无法读取（${error.code}）：${error.message}`] };
    throw error;
  }
  return readArtworkImage(image);
}

export function readArtworkImage(image: ReturnType<typeof decodePng>): { grid: Grid } | { problems: string[] } {
  const rows: string[] = [];
  const bad: string[] = [];
  let badCount = 0;
  for (let y = 0; y < image.height; y++) {
    let row = "";
    for (let x = 0; x < image.width; x++) {
      const o = (y * image.width + x) * 4;
      const [r, g, b, a] = [image.data[o], image.data[o + 1], image.data[o + 2], image.data[o + 3]] as number[];
      const key = a === 255 ? byRgb.get(((r as number) << 16) | ((g as number) << 8) | (b as number)) : undefined;
      if (a === 0) row += EMPTY_CELL;
      else if (key !== undefined) row += key;
      else {
        badCount += 1;
        if (bad.length < SHOWN) bad.push(`(${x},${y}) rgba(${r},${g},${b},${a})`);
        row += EMPTY_CELL;
      }
    }
    rows.push(row);
  }
  if (badCount > 0)
    return { problems: [`${badCount} 个像素既不是不透明的调色板颜色，也不是全透明，如 ${bad.join("、")}`] };
  return { grid: { width: image.width, height: image.height, rows } };
}

/** 画作来源（B2-0005 §3，R23）：现行为外部导入或程序画，其余只见于旧件。 */
export type SourceKind = "generated" | "imported" | "procedural" | "composed" | "cropped";

/** 保真分存一位小数的百分比（0.001），与边界密度同一精度。 */
const ratio3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * 画作件的属性（B2-0005 §6）：名称是写画面时起的中文名（尺寸是属性，不进名称）；量由网格测得；`fidelity` 是前景的像素
 * 一致率（只进属性与报告），没有原图可比时为 null、不写。画面层读数与判定取评估器的 `picture`（一把尺子、只模拟一次）；
 * 不传时现量（测试与夹具用）。
 */
export function artworkAttributes(
  given: {
    readonly title: string;
    readonly size: ArtSize;
    readonly source_kind: SourceKind;
    readonly usage: Usage;
  },
  grid: Grid,
  fidelity: number | null,
  picture: PictureAssessment = assessPicture(grid, given.size, fidelity),
): AttributeValues {
  return {
    usage: given.usage,
    source_kind: given.source_kind,
    title: given.title,
    size: given.size.key,
    transparent: given.size.composition === "SUBJECT",
    ...measuredAttributes(grid, given.size, picture),
    ...(fidelity === null ? {} : { fidelity: ratio3(fidelity) }),
    picture_model: picture.resolved.model.key,
    picture_model_version: picture.resolved.model.version,
    picture_hit: picture.hit,
    picture_loss: picture.loss,
  };
}

/**
 * 由原件测得的属性：量与画作特征（B2-0006 §5）。特征按原件与该预设的默认 Smax 算（S4）；出关时另按合并到 N 后的
 * 网格与规格 Smax 重算 `ceiling_dock`（关卡属性）。
 */
function measuredAttributes(grid: Grid, size: ArtSize, picture: PictureAssessment): Record<string, number> {
  const stats = gridStats(grid);
  const features = artworkFeatures(grid, size.smax);
  const texture = textureOf(grid);
  const v = picture.values;
  const structure = structureReadings(grid);
  const reference = referenceDistances(grid);
  return {
    beads: stats.beads,
    colors: stats.colors,
    accent_colors: accentColors(grid, size).length,
    min_color_beads: stats.minColorBeads,
    layers: features.layers,
    occluded_colors: features.occludedColors,
    occluded_cars: features.occludedCars,
    max_occlusion: Math.round((features.maxOcclusion / OCCLUSION_SCALE) * 1000) / 1000,
    dependency_cycles: features.dependencyCycles,
    ceiling_dock: features.ceilingDock,
    edge_density: texture.edgeDensity,
    mean_region: texture.meanRegion,
    choice: picture.recorded.choice,
    narrow: v.narrow,
    occluded_share: v.occluded_share,
    top_region: v.top_region,
    row_colors: v.row_colors,
    ...Object.fromEntries(CHOICE_KEYS.map((k) => [k, v[k]])),
    big_share: v.big_share,
    locked: v.locked,
    leak: v.leak,
    noise: v.noise,
    region_cv: structure.regionCv,
    max_gate_share: structure.maxGateShare,
    lock_depth: structure.lockDepth,
    color_entropy: structure.colorEntropy,
    outline_coverage: structure.outlineCoverage,
    colorfulness: structure.colorfulness,
    pattern_kl: reference.patternKl,
    area_w1: reference.areaW1,
    flat_noise: v.flat_noise,
    eff_colors: v.eff_colors,
    mirror: v.mirror,
    edge_de: v.edge_de,
    hard_edges: v.hard_edges,
  };
}

/** `artwork.validate_content`：原件是调色板 PNG、尺寸等于属性里的预设、空格合乎构图、测得的量与属性一致。 */
export function validateArtworkContent(content: Uint8Array, attributes: AttributeValues): readonly string[] {
  const read = readArtworkPng(content);
  if ("problems" in read) return read.problems;
  const preset = ART_SIZES.find((s) => s.key === attributes.size);
  if (preset === undefined) return [`属性 size 为 ${String(attributes.size)}，不是预设尺寸`];
  if (typeof attributes.transparent !== "boolean")
    return [`属性 transparent 为 ${String(attributes.transparent)}，应为布尔`];
  const size = withTransparent(preset, attributes.transparent);
  const { grid } = read;
  if (grid.width !== size.width || grid.height !== size.height)
    return [`原件 ${grid.width}×${grid.height}，预设 ${size.key} 是 ${size.width}×${size.height}`];
  const checks = admissionChecks(grid, size);
  const problems = failedChecks(checks);
  if (checks.some((check) => check.id === "EXIT" && !check.ok)) return problems;
  // 保真分不影响读数，核对时按无原图量。
  for (const [name, value] of Object.entries(measuredAttributes(grid, size, assessPicture(grid, size, null))))
    if (attributes[name] !== value) problems.push(`属性 ${name} 为 ${String(attributes[name])}，画作实际为 ${value}`);
  return problems;
}

/** 关卡内嵌画作的形状（`ArtworkGrid`，B2-0003 §1）：调色板只含用到的颜色，按调色板序。 */
export function artworkGridOf(grid: Grid): {
  width: number;
  height: number;
  palette: Record<string, string>;
  rows: string[];
} {
  const used = new Set(grid.rows.join("").replaceAll(EMPTY_CELL, ""));
  const palette = Object.fromEntries(PALETTE.filter((c) => used.has(c.key)).map((c) => [c.key, c.hex]));
  return { width: grid.width, height: grid.height, palette, rows: [...grid.rows] };
}
