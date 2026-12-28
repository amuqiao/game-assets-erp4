// 出关步骤 ① 准入（B2-0010 §2 ①，R28–R30、R32、R19）：纯函数，毫秒级，结果作根 Job 的检查点（可 JSON）。
//   规格：形状 + 语义一次报全，不合法 → `PIXEL_BUS_SPEC_INVALID`。
//   画作：读 PNG 原件 → 预设尺寸 → 原件颜色数在该预设区间内；不符 → `PIXEL_BUS_ARTWORK_NOT_ADMITTED`（逐条）。
//   解析规格到该尺寸 → 由根种子取 N（规格颜色区间 ∩ [尺寸下限, 原件颜色数]；交集为空 → NOT_ADMITTED，只能往下合并）
//   → 按「色差 × 边界惩罚」现算合并到 N（明细进报告，R28）→ 特征（按合并后网格与规格 Smax）→ 车队（Smax 平均拆车）
//   → 由根种子在所选难度区间（取自难度模型） [lo + ε, hi − ε] 内抽目标点。胜率没有事前判据，准入不判不可达（B2-0010 §2）；
//   `ceiling_dock` 只进报告。规格摘要对生效规格求（按尺寸解析后 + 模型名、版本、难度区间与 ε，B2-0008 §3）。
import { createHash } from "node:crypto";
import { admissionChecks, failedChecks, gridStats } from "../../shared/artwork/admission.ts";
import { type MergeStep, mergeToN } from "../../shared/artwork/merge.ts";
import { artSizeByKey, withTransparent } from "../../shared/artwork/sizes.ts";
import {
  artworkFeatures,
  beadCounts,
  type CarSpec,
  deriveFleet,
  drawN,
  drawTarget,
  type Interval,
  type MechanismOverlay,
  type MechLevel,
  mechLevelOf,
  OCCLUSION_SCALE,
  overlaySpec,
  type ResolvedSpec,
  resolveSpec,
  SIZE_PRESETS,
  type SizeKey,
  type SpecInput,
  type SpecProblem,
  sizeOf,
  slotRange,
  specKeyOf,
} from "../../shared/index.ts";
import { artworkGridOf, readArtworkPng } from "../art/artwork-file.ts";
import { DIFFICULTY_RULERS } from "../registries.ts";
import { parseSpec } from "../spec.ts";

export const ARTWORK_NOT_ADMITTED = "PIXEL_BUS_ARTWORK_NOT_ADMITTED";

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
  /** 规格（子 Job 按尺寸自行解析）。 */
  readonly spec: SpecInput;
  /** 关卡属性 `spec_key`：预设名，内联规格为 `custom`。 */
  readonly specKey: string;
  /** 规格摘要：生效规格规范 JSON 的 sha256 前 16 位（B2-0008 §3）。 */
  readonly specDigest: string;
  readonly resolved: ResolvedSpec;
  /** 本关生效的机制密度（属性 `mech_level`）与叠加参数。 */
  readonly mechLevel: MechLevel;
  readonly overlay: MechanismOverlay;
  /** 画作原件的颜色数（合并前）。 */
  readonly sourceColors: number;
  /** 取 N 的区间与取到的 N（R30）。 */
  readonly nRange: Interval;
  readonly n: number;
  /** 合并明细（逐步保真分是逐格口径，B2-0005 §4.1）；原件颜色数已 = N 时为空。 */
  readonly merges: readonly MergeStep[];
  readonly artwork: LevelArtworkGrid;
  readonly fleet: readonly CarSpec[];
  /** 由种子抽到的难度模型胜率目标点（R32）。 */
  readonly target: number;
  readonly features: AdmissionFeatures;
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

/** 生效规格：按尺寸解析后的规格，加难度模型名、版本、难度区间与 ε（B2-0008 §3）。配置不进摘要。 */
export function effectiveSpecOf(spec: ResolvedSpec) {
  const d = spec.difficulty;
  return {
    key: spec.key,
    title: spec.title,
    size: spec.size,
    difficulty: { model: d.model, version: d.version, tier: d.tier, interval: d.interval, tolerance: d.tolerance },
    structure: {
      seat_cap: spec.seatCap,
      steps: spec.steps ?? undefined,
      colors: spec.colors,
      blind_max: spec.blindMax,
      dock_slack_min: spec.dockSlackMin,
      // 权重已补成缺省各 1（省略与显式写缺省得到同一摘要）。
      mechanisms: spec.mechanisms,
      // 缺省（null）时省略，没写这一项的规格摘要不变。
      tunnel_length: spec.tunnelLength ?? undefined,
    },
  };
}

export const specDigestOf = (spec: ResolvedSpec): string =>
  createHash("sha256")
    .update(canonicalJson(effectiveSpecOf(spec)))
    .digest("hex")
    .slice(0, 16);

const round3 = (v: number) => Math.round(v * 1000) / 1000;

const specInvalid = (problems: readonly SpecProblem[]): AdmitOutcome => ({
  ok: false,
  code: "PIXEL_BUS_SPEC_INVALID",
  detail: problems.map((p) => (p.path === "" ? p.message : `${p.path}：${p.message}`)).join("\n"),
});

/** `overlay`：叠加的机制密度（B2-0008 §3）；先叠加到顶层规格，再按尺寸解析。 */
export function admitLevel(
  png: Uint8Array,
  specInput: SpecInput,
  root: bigint,
  overlay: MechanismOverlay = "none",
): AdmitOutcome {
  const parsed = parseSpec(specInput);
  if (!parsed.ok) return specInvalid(parsed.problems);
  const overlaid = overlaySpec(parsed.spec, overlay);
  if (!overlaid.ok) return specInvalid(overlaid.problems);
  const spec = overlaid.spec;

  const read = readArtworkPng(png);
  if ("problems" in read) return { ok: false, code: ARTWORK_NOT_ADMITTED, detail: read.problems.join("；") };
  const { grid } = read;
  const preset = sizeOf(grid.width, grid.height);
  if (preset === null)
    return {
      ok: false,
      code: ARTWORK_NOT_ADMITTED,
      detail: `画作 ${grid.width}×${grid.height} 不是预设尺寸（${SIZE_PRESETS.map((s) => `${s.width}×${s.height}`).join("、")}）`,
    };
  // 原图件已核验声明的构图。出关只消费网格，允许合法的透明主体，不能根据画幅再强制铺满。
  const problems = failedChecks(admissionChecks(grid, withTransparent(artSizeByKey(preset.key), true)));
  if (problems.length > 0) return { ok: false, code: ARTWORK_NOT_ADMITTED, detail: problems.join("；") };
  const sourceColors = gridStats(grid).colors;

  const resolved = resolveSpec(spec, preset.key, DIFFICULTY_RULERS.get(spec.difficulty.model));
  const drawn = drawN(resolved, sourceColors, root);
  if (!drawn.ok) return { ok: false, code: ARTWORK_NOT_ADMITTED, detail: drawn.detail };
  const merged = mergeToN(grid, drawn.n);
  const features = artworkFeatures(merged.grid, resolved.seatCap);
  const fleet = deriveFleet(beadCounts(merged.grid.rows), resolved.seatCap);
  const stepRange = productionSteps(fleet.length, resolved.mechanisms);
  if (resolved.steps !== null && (stepRange[1] < resolved.steps[0] || stepRange[0] > resolved.steps[1]))
    return {
      ok: false,
      code: "PIXEL_BUS_CONSTRAINT_UNMET",
      detail: `${fleet.length} 辆车在当前机制要求下需 ${stepRange[0]}–${stepRange[1]} 步，不满足要求 ${resolved.steps[0]}–${resolved.steps[1]} 步；请调整座位上限、机制或步数要求`,
    };
  const target = drawTarget(resolved.difficulty, root);

  const occluded = features.colors
    .filter((c) => c.occlusion > 0)
    .sort((a, b) => b.occlusion - a.occlusion || (a.key < b.key ? -1 : 1))
    .map((c) => ({ color: c.key, share: round3(c.occlusion / OCCLUSION_SCALE), cars: c.cars }));
  return {
    ok: true,
    admission: {
      size: preset.key,
      spec,
      specKey: specKeyOf(specInput),
      specDigest: specDigestOf(resolved),
      resolved,
      mechLevel: mechLevelOf(resolved, overlay),
      overlay,
      sourceColors,
      nRange: drawn.range,
      n: drawn.n,
      merges: merged.steps,
      artwork: artworkGridOf(merged.grid),
      fleet,
      target,
      features: {
        layers: features.layers,
        ceilingDock: features.ceilingDock,
        occluded,
        occludedCars: features.occludedCars,
        dependencyCycles: features.dependencyCycles,
        dependencyDepth: features.dependencyDepth,
      },
    },
  };
}

/** 只用车数与机制给出安全界限，最终步数须由实际双车对数复核。 */
export function productionSteps(cars: number, mechanisms: ResolvedSpec["mechanisms"]): readonly [number, number] {
  if (mechanisms === null) return [cars, cars];
  if ("teach" in mechanisms) return mechanisms.teach === "pair" ? [cars - 1, cars - 1] : [cars, cars];
  if (mechanisms.weights.pair === 0 || mechanisms.density[1] === 0) return [cars, cars];
  return [Math.max(1, cars - Math.min(Math.floor(cars / 2), slotRange(mechanisms.density, cars)[1])), cars];
}
