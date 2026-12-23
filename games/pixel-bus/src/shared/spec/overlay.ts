// 机制叠加（R51，B2-0008 §3）：难度预设只按难度给，机制作为可选参数叠加。先叠加、后按尺寸解析：所选机制密度写进规格顶层
// `structure.mechanisms`（权重取缺省），再由 `by_size` 按键整体替换。只能叠在机制完全为空的规格上。
import type { Interval, ResolvedSpec, SpecInput, SpecProblem } from "./types.ts";

/** 叠加参数：无 / 轻 / 中 / 重。 */
export type MechanismOverlay = "none" | "light" | "medium" | "heavy";

/** 机制密度（骨架常量，暂定，B2-0008 §3）：机制车占本关车数的比例区间。 */
export const MECHANISM_DENSITY: { readonly [K in Exclude<MechanismOverlay, "none">]: Interval } = {
  light: [0.05, 0.08],
  medium: [0.09, 0.12],
  heavy: [0.13, 0.18],
};

/** 本关实际的机制密度（属性 `mech_level`，B2-0003 §4）。 */
export type MechLevel = MechanismOverlay | "custom" | "teach";

/** 叠加机制密度的标题后缀。 */
export const OVERLAY_TITLE: { readonly [K in Exclude<MechanismOverlay, "none">]: string } = {
  light: "轻机制",
  medium: "中机制",
  heavy: "重机制",
};

export type Overlaid =
  | { readonly ok: true; readonly spec: SpecInput }
  | { readonly ok: false; readonly problems: SpecProblem[] };

/** 把叠加的机制密度写进顶层机制要求；规格顶层机制要求非 null，或任一 `by_size` 显式声明机制时拒绝（`SPEC_MECHANISMS_TWICE`）。 */
export function overlaySpec(spec: SpecInput, overlay: MechanismOverlay): Overlaid {
  if (overlay === "none") return { ok: true, spec };
  const problems: SpecProblem[] = [];
  const twice = (path: string) =>
    problems.push({
      path,
      code: "SPEC_MECHANISMS_TWICE",
      message: `规格 ${spec.key} 已自带机制要求，不能再叠加${OVERLAY_TITLE[overlay]}`,
    });
  if (spec.structure.mechanisms !== null) twice("structure.mechanisms");
  for (const [size, override] of Object.entries(spec.by_size ?? {}))
    if (override?.structure?.mechanisms !== undefined) twice(`by_size.${size}.structure.mechanisms`);
  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    spec: { ...spec, structure: { ...spec.structure, mechanisms: { density: MECHANISM_DENSITY[overlay] } } },
  };
}

/** 解析后的机制密度：无机制记 none；教学记 teach；叠加记所选密度；内联写密度记 custom。 */
export function mechLevelOf(resolved: ResolvedSpec, overlay: MechanismOverlay): MechLevel {
  const m = resolved.mechanisms;
  if (m === null) return "none";
  if ("teach" in m) return "teach";
  return overlay === "none" ? "custom" : overlay;
}
