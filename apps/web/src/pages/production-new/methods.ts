// 生产入口按 G3 的关系折叠。历史记录、预设、重新生产与定时仍指向精确的任务类型。
import type { RJSFSchema } from "@rjsf/utils";
import type { JobType } from "../../api/queries/games.ts";
import { asSchema } from "../../components/params-form/schema-ui.ts";

export function methodGroups(types: readonly JobType[], product: string) {
  const standard: JobType[] = [],
    calibration: JobType[] = [],
    related: JobType[] = [];
  for (const job of types) {
    const method = job.production_method;
    if (!method) {
      standard.push(job);
      continue;
    }
    if (method.entry_type !== job.type) continue;
    if (method.primary_product_id !== product) related.push(job);
    else if (method.purpose === "CALIBRATION") calibration.push(job);
    else standard.push(job);
  }
  const order = (job: JobType) =>
    job.production_method?.purpose === "PREFERRED" ? 0 : job.product_ids.length > 1 ? 1 : job.inputs.length ? 2 : 3;
  if (standard.some((j) => j.production_method?.purpose === "PREFERRED")) standard.sort((a, b) => order(a) - order(b));
  if (calibration.every((j) => j.production_method?.route)) calibration.sort(byRoute);
  return { standard, calibration, related };
}

export function byRoute(a: JobType, b: JobType) {
  return (a.production_method?.route?.code ?? "").localeCompare(b.production_method?.route?.code ?? "", "en", {
    numeric: true,
  });
}

export function methodDetails(job: JobType) {
  const props = (job.params_schema as RJSFSchema).properties ?? {};
  const sizes = job.production_method?.axis?.values.map((value) => value.title);
  const split = Object.values(props).some((p) => asSchema(p)?.["x-parameter-role"] === "SCENE_THEME");
  const mode = job.production_method?.batch_type
    ? `${singleLabel(job)} / 批量`
    : split
      ? "AI 背景 / 程序背景"
      : props.candidates
        ? "多候选"
        : null;
  return { sizes: sizes?.join(" · "), mode };
}

export function singleLabel(job: JobType) {
  const props = (job.params_schema as RJSFSchema).properties ?? {};
  return Object.values(props).some((p) => asSchema(p)?.["x-parameter-role"] === "ART_BRIEF") ? "单张" : "单次";
}
