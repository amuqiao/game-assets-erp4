// 游戏用任务元数据声明取景能力，工作台只读取声明并呈现标注。
import type { components } from "@erp4/api-types";

type JobType = components["schemas"]["JobType"];
type Item = components["schemas"]["Item"];
export type FocusBox = readonly [number, number, number, number];
export interface FocusView {
  title: string;
  width: number;
  height: number;
  top: number;
  bottom: number;
}
export interface FocusDeclaration {
  source: string;
  match: Record<string, string | number | boolean>;
  anchors: readonly [string, string];
  initial: FocusBox;
  guide: FocusBox;
  samples: FocusView[];
  generateType: string;
  views: FocusView[];
}
const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export function validFocus(box: readonly number[], width: number, height: number) {
  const [l, t, r, b] = box;
  return (
    box.length === 4 &&
    box.every(Number.isInteger) &&
    Number(l) >= 0 &&
    Number(t) >= 0 &&
    Number(r) <= width &&
    Number(b) <= height &&
    Number(l) < Number(r) &&
    Number(t) < Number(b)
  );
}
const normalizedBox = (v: unknown): v is FocusBox =>
  Array.isArray(v) &&
  v.length === 4 &&
  v.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1) &&
  v[0] < v[2] &&
  v[1] < v[3];
const validViews = (values: unknown, max: number): values is FocusView[] =>
  Array.isArray(values) &&
  values.length > 0 &&
  values.length <= max &&
  new Set(values.map((v) => (object(v) ? v.title : undefined))).size === values.length &&
  values.every(
    (v) =>
      object(v) &&
      typeof v.title === "string" &&
      v.title.trim().length > 0 &&
      [v.width, v.height, v.top, v.bottom].every((n) => typeof n === "number" && Number.isFinite(n)) &&
      Number(v.width) > 0 &&
      Number(v.height) > 0 &&
      Number(v.top) >= 0 &&
      Number(v.top) < Number(v.bottom) &&
      Number(v.bottom) <= Number(v.height),
  );
export function focusDeclaration(job: JobType): FocusDeclaration | null {
  const schema = job.params_schema;
  const marker =
    object(schema.properties) && object(schema.properties.left) ? schema.properties.left["x-image-focus"] : undefined;
  if (marker === undefined) return null;
  if (
    !object(marker) ||
    typeof marker.source !== "string" ||
    !/^[a-z][a-z0-9_]*$/.test(marker.source) ||
    !job.inputs.some((x) => x.role === marker.source && job.product_ids.includes(x.product_id)) ||
    !object(marker.match) ||
    Object.values(marker.match).some(
      (v) => !["string", "number", "boolean"].includes(typeof v) || (typeof v === "number" && !Number.isFinite(v)),
    ) ||
    !Array.isArray(marker.anchors) ||
    marker.anchors.length !== 2 ||
    marker.anchors.some((x) => typeof x !== "string" || !/^[a-z][a-z0-9_]*$/.test(x)) ||
    marker.anchors[0] === marker.anchors[1] ||
    !normalizedBox(marker.initial) ||
    !normalizedBox(marker.guide) ||
    marker.guide[0] < marker.initial[0] ||
    marker.guide[1] < marker.initial[1] ||
    marker.guide[2] > marker.initial[2] ||
    marker.guide[3] > marker.initial[3] ||
    !validViews(marker.views, 8) ||
    !validViews(marker.samples, 128) ||
    typeof marker.generateType !== "string" ||
    !/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/.test(marker.generateType)
  )
    throw new Error("取景声明无效，请检查任务合同");
  return marker as unknown as FocusDeclaration;
}
export function focusJob(jobs: readonly JobType[], item: Item) {
  if (item.deleted_at !== null || item.media_type !== "image/png" || item.attributes.layers !== undefined) return null;
  const matches = jobs.flatMap((job) => {
    if (!job.product_ids.includes(item.product_id)) return [];
    const declaration = focusDeclaration(job);
    return declaration && Object.entries(declaration.match).every(([k, v]) => item.attributes[k] === v)
      ? [{ job, declaration }]
      : [];
  });
  if (matches.length > 1) throw new Error("这个产品有多个取景任务，请检查任务合同");
  return matches[0] ?? null;
}
export function initialFocus(item: Item, declaration: FocusDeclaration, width: number, height: number) {
  const anchors = item.attributes.anchors;
  if (
    Array.isArray(anchors) &&
    anchors.some(
      (a, i) => typeof a !== "string" || !declaration.anchors[i] || !a.startsWith(`${declaration.anchors[i]}@`),
    )
  )
    throw new Error("原图已有其他锚点，不能用主体框覆盖");
  const found = declaration.anchors.map((name) => {
    const values = Array.isArray(anchors)
      ? anchors.filter((x) => typeof x === "string" && x.startsWith(`${name}@`))
      : [];
    if (values.length > 1) throw new Error("主体框锚点重复");
    if (values.length === 0) return null;
    const match = /@((?:0|1)(?:\.\d{1,4})?),((?:0|1)(?:\.\d{1,4})?)$/.exec(String(values[0]));
    if (!match || Number(match[1]) > 1 || Number(match[2]) > 1) throw new Error("主体框锚点格式无效");
    return [Number(match[1]), Number(match[2])] as const;
  });
  if (found.some(Boolean) && found.some((v) => !v)) throw new Error("主体框锚点不完整");
  const [min, max] = found;
  const saved = Boolean(min && max);
  const normalized = min && max ? [...min, ...max] : declaration.initial;
  const box = normalized.map((v, i) => Math.round(v * (i % 2 === 0 ? width : height))) as unknown as FocusBox;
  if (!validFocus(box, width, height)) throw new Error("主体框超出原图或范围无效");
  return { box, saved };
}
export function fitFocus(width: number, height: number, box: FocusBox, view: FocusView) {
  if (!validFocus(box, width, height)) throw new Error("主体框范围无效");
  const [l, t, r, b] = box;
  const scale = Math.min(
    Math.max(view.width / width, view.height / height),
    view.width / (r - l),
    (view.bottom - view.top) / (b - t),
  );
  const w = width * scale,
    h = height * scale;
  const place = (min: number, max: number, screen: number, size: number) => {
    const low = size >= screen ? screen - size : (screen - size) / 2,
      high = size >= screen ? 0 : low;
    const from = Math.max(min, low),
      to = Math.min(max, high);
    const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
    return from <= to ? clamp((min + max) / 2, from, to) : clamp((low + high) / 2, min, max);
  };
  const x = place(-l * scale, view.width - r * scale, view.width, w),
    y = place(view.top - t * scale, view.bottom - b * scale, view.height, h);
  return {
    x,
    y,
    width: w,
    height: h,
    gap: x > 1e-6 || y > 1e-6 || x + w < view.width - 1e-6 || y + h < view.height - 1e-6,
  };
}

export function focusCoverage(width: number, height: number, box: FocusBox, samples: readonly FocusView[]) {
  if (!validFocus(box, width, height)) throw new Error("主体框范围无效");
  const gaps = samples.filter((view) => fitFocus(width, height, box, view).gap).map((view) => view.title);
  return { total: samples.length, covered: samples.length - gaps.length, gaps };
}
