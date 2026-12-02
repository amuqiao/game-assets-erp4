// 平台给游戏生产类型与批量类型加的参数（ADR-0025 §1–§2）：保留键 `preference` 与 `target_grade`。引擎按它们跑，装配校验
// 按它们检查预设，`@erp4/sdk/testing` 的 Job 夹具按它们解析参数，三处用同一份纯函数（ADR-0027 §7）。
import { z } from "zod";
import type { ProductionJobDeclaration } from "./jobs.ts";
import { gradeRef } from "./refs.ts";

/** 声明了偏好的类型的 `preference` 参数（取值限于允许的偏好，默认取声明的默认）。 */
function preferenceParam(job: ProductionJobDeclaration): Record<string, z.ZodType> {
  const [first, ...rest] = job.preferences?.allowed ?? [];
  return first === undefined || job.preferences === undefined
    ? {}
    : { preference: z.enum([first, ...rest]).default(job.preferences.default) };
}

/**
 * 生产类型接受的参数：游戏自己的；声明了偏好时的 `preference`；以及产品的可选 `target_grade`。
 */
export function productionParams(job: ProductionJobDeclaration): z.ZodObject {
  return job.params.extend({ ...preferenceParam(job), target_grade: gradeRef(job.product).optional() });
}

/**
 * 批量类型接受的参数：游戏自己的，加上交给每个条目的条目类型平台参数——条目类型声明了偏好时的 `preference`、产品的
 * `target_grade`（`select: MATCHED` 时必填，ADR-0015 §7）。
 */
export function batchParams(
  batch: { readonly params: z.ZodObject; readonly select: "ALL" | "MATCHED" },
  entry: ProductionJobDeclaration,
): z.ZodObject {
  const target = gradeRef(entry.product);
  return batch.params.extend({
    ...preferenceParam(entry),
    target_grade: batch.select === "MATCHED" ? target : target.optional(),
  });
}
