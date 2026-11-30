// 出关步骤 ① 准入（B2-0010 §2 ①，R28–R30、R32、R19）：纯函数，毫秒级，结果作根 Job 的检查点（可 JSON）。
//   规格：形状 + 语义一次报全，不合法 → `BEAD_BUS2_SPEC_INVALID`。
//   画作：读 PNG 原件 → 预设尺寸 → 原件颜色数在该预设区间内；不符 → `BEAD_BUS2_ARTWORK_NOT_ADMITTED`（逐条）。
//   解析规格到该尺寸 → 由根种子取 N（规格颜色区间 ∩ [尺寸下限, 原件颜色数]；交集为空 → NOT_ADMITTED，只能往下合并）
//   → 按「色差 × 边界惩罚」现算合并到 N（明细进报告，R28）→ 特征（按合并后网格与规格 Smax）→ 车队（Smax 平均拆车）
//   → 由根种子抽各指标目标点 → 不可达判定（t_dock > ceiling_dock 时按策略：nearest 照常、预留的两种报未实现）。
import { createHash } from "node:crypto";
import {
  artworkFeatures,
  beadCounts,
  type CarSpec,
  deriveFleet,
  drawN,
  drawTargets,
  type Interval,
  OCCLUSION_SCALE,
  type ResolvedSpec,
  resolveSpec,
  type SizeKey,
  type SpecInput,
  sizeOf,
  type Targets,
} from "../../shared/index.ts";
import { artworkGridOf, readArtworkPng } from "../art/artwork-file.ts";
import { type MergeStep, mergeToN } from "../art/merge.ts";
import { parseSpec } from "../spec.ts";
import { decideUnreachable } from "./unreachable.ts";

export const ARTWORK_NOT_ADMITTED = "BEAD_BUS2_ARTWORK_NOT_ADMITTED";

/** 关卡内嵌画作（合并到 N 后）。 */
export type LevelArtworkGrid = ReturnType<typeof artworkGridOf>;

/** 报告与属性用的特征摘要（B2-0006 §4，按合并到 N 后的网格与规格 Smax 算）。 */
export interface AdmissionFeatures {
  readonly layers: number;
  readonly ceilingDock: number;
  /** 被遮挡的颜色：键、遮挡度（0–1）与按 Smax 拆出的车数，遮挡度从高到低。 */
  readonly occluded: readonly { readonly color: string; readonly share: number; readonly cars: number }[];
  readonly occludedCars: number;
  readonly dependencyCycles: number;
  readonly dependencyDepth: number;
}

export interface Admission {
  readonly size: SizeKey;
  /** 生效的规格（已套用 `on_unreachable` 覆盖）；子 Job 按尺寸自行解析。 */
  readonly spec: SpecInput;
  /** 规格摘要：规范 JSON 的 sha256 前 16 位（B2-0008 §3）。 */
  readonly specDigest: string;
  readonly resolved: ResolvedSpec;
  /** 画作原件的颜色数（合并前）。 */
  readonly sourceColors: number;
  /** 取 N 的区间与取到的 N（R30）。 */
  readonly nRange: Interval;
  readonly n: number;
  /** 合并明细（逐步保真分是逐格口径，B2-0005 §4.1）；原件颜色数已 = N 时为空。 */
  readonly merges: readonly MergeStep[];
  readonly artwork: LevelArtworkGrid;
  readonly fleet: readonly CarSpec[];
  /** 生效的目标点（R32）。 */
  readonly targets: Targets;
  readonly features: AdmissionFeatures;
  /** 不可达策略触发时：策略与说明（未触发为 null）。 */
  readonly unreachable: { readonly policy: string; readonly note: string } | null;
}

export type AdmitOutcome =
  | { readonly ok: true; readonly admission: Admission }
  | { readonly ok: false; readonly code: string; readonly detail: string };

/** 规范 JSON：对象键按字母序、去掉 undefined，同一规格同一串。 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

export const specDigestOf = (spec: SpecInput): string =>
  createHash("sha256").update(canonicalJson(spec)).digest("hex").slice(0, 16);

const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function admitLevel(png: Uint8Array, specInput: SpecInput, root: bigint): AdmitOutcome {
  const parsed = parseSpec(specInput);
  if (!parsed.ok)
    return {
      ok: false,
      code: "BEAD_BUS2_SPEC_INVALID",
      detail: parsed.problems.map((p) => (p.path === "" ? p.message : `${p.path}：${p.message}`)).join("\n"),
    };
  const spec = parsed.spec;

  const read = readArtworkPng(png);
  if ("problems" in read) return { ok: false, code: ARTWORK_NOT_ADMITTED, detail: read.problems.join("；") };
  const { grid } = read;
  const preset = sizeOf(grid.width, grid.height);
  if (preset === null)
    return {
      ok: false,
      code: ARTWORK_NOT_ADMITTED,
      detail: `画作 ${grid.width}×${grid.height} 不是预设尺寸（17×18、24×28、30×32、38×42、38×52）`,
    };
  const sourceColors = Object.keys(beadCounts(grid.rows)).length;
  if (sourceColors < preset.colors.min || sourceColors > preset.colors.max)
    return {
      ok: false,
      code: ARTWORK_NOT_ADMITTED,
      detail: `画作 ${sourceColors} 色，不在预设 ${preset.key} 的颜色区间 ${preset.colors.min}–${preset.colors.max} 内`,
    };

  const resolved = resolveSpec(spec, preset.key);
  const drawn = drawN(resolved, sourceColors, root);
  if (!drawn.ok) return { ok: false, code: ARTWORK_NOT_ADMITTED, detail: drawn.detail };
  const merged = mergeToN(grid, drawn.n);
  const features = artworkFeatures(merged.grid, resolved.seatCap);
  const fleet = deriveFleet(beadCounts(merged.grid.rows), resolved.seatCap);
  const drawnTargets = drawTargets(resolved, root);

  const unreachable = decideUnreachable(resolved.onUnreachable, {
    targets: drawnTargets,
    ceilingDock: features.ceilingDock,
  });
  if (unreachable.triggered && unreachable.decision.action === "fail")
    return { ok: false, code: unreachable.decision.code, detail: unreachable.decision.detail };

  const occluded = features.colors
    .filter((c) => c.occlusion > 0)
    .sort((a, b) => b.occlusion - a.occlusion || (a.key < b.key ? -1 : 1))
    .map((c) => ({ color: c.key, share: round3(c.occlusion / OCCLUSION_SCALE), cars: c.cars }));
  return {
    ok: true,
    admission: {
      size: preset.key,
      spec,
      specDigest: specDigestOf(spec),
      resolved,
      sourceColors,
      nRange: drawn.range,
      n: drawn.n,
      merges: merged.steps,
      artwork: artworkGridOf(merged.grid),
      fleet,
      targets:
        unreachable.triggered && unreachable.decision.action === "generate"
          ? unreachable.decision.targets
          : drawnTargets,
      features: {
        layers: features.layers,
        ceilingDock: features.ceilingDock,
        occluded,
        occludedCars: features.occludedCars,
        dependencyCycles: features.dependencyCycles,
        dependencyDepth: features.dependencyDepth,
      },
      unreachable:
        unreachable.triggered && unreachable.decision.action === "generate"
          ? { policy: unreachable.policy, note: unreachable.decision.note }
          : null,
    },
  };
}
