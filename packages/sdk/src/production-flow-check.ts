// 生产声明的装配校验与独立快照（ADR-0048）。
import type { z } from "zod";
import type { JobDeclaration } from "./jobs.ts";
import { type ProductionAxis, ProductionAxisSchema, ProductionFlowSchema } from "./production-flow.ts";
import { jsonSchemaOf } from "./schema.ts";

type AnyJobDeclaration = JobDeclaration<z.ZodObject, z.ZodType>;

/** 默认只说明整个任务，批量明确聚合正式入口。每次返回独立的 JSON 快照。 */
export function productionFlow(job: AnyJobDeclaration): z.infer<typeof ProductionFlowSchema> {
  return ProductionFlowSchema.parse(
    job.flow ??
      (job.kind === "BATCH"
        ? [
            {
              key: "entries",
              title: "生产条目",
              kind: "CHILD",
              child_types: [job.entry_type],
              after: [],
              note: "按冻结计划生产并汇总条目结果",
            },
          ]
        : [{ key: "execute", title: job.title, kind: "JOB", after: [], ...(job.paid ? { paid: true } : {}) }]),
  );
}

/** 拓扑顺序使依赖的解释固定，拒绝重复归属和没有实际记录来源的绑定。 */
export function checkProductionFlow(job: AnyJobDeclaration): void {
  checkFlowNodes(productionFlow(job), {
    type: job.type,
    execution: job.kind === "BATCH" ? "ORCHESTRATED" : job.execution,
    steps: job.kind === "BATCH" ? [] : job.steps,
    child_types: job.kind === "BATCH" ? [job.entry_type] : job.execution === "ORCHESTRATED" ? job.child_types : [],
  });
}

/** 引擎与游戏登记共用同一套中性证据绑定校验。 */
export function checkFlowNodes(
  nodes: unknown,
  binding: {
    readonly type: string;
    readonly execution: "LEAF" | "ORCHESTRATED";
    readonly steps?: readonly { readonly key: string; readonly title: string }[] | undefined;
    readonly child_types?: readonly string[] | undefined;
  },
): void {
  const seen = new Set<string>();
  const boundChildren = new Set<string>();
  const children = new Set(binding.child_types ?? []);
  const steps = new Set(binding.steps?.map((step) => step.key));
  const flow = ProductionFlowSchema.parse(nodes);
  for (const node of flow) {
    const fail = () => {
      throw Error(`Invalid production flow: ${binding.type}/${node.key}`);
    };
    if (
      !node.key.trim() ||
      !node.title.trim() ||
      seen.has(node.key) ||
      new Set(node.after).size !== node.after.length ||
      node.after.some((key) => !seen.has(key))
    )
      fail();
    if (node.kind === "JOB" && flow.length !== 1) fail();
    if (node.kind === "STEP" && (binding.execution !== "ORCHESTRATED" || !steps.has(node.key))) fail();
    if (node.kind !== "CHILD" && node.child_types !== undefined) fail();
    if (node.kind === "CHILD") {
      if (!node.child_types?.length || new Set(node.child_types).size !== node.child_types.length) fail();
      for (const type of node.child_types ?? []) {
        if (!children.has(type) || boundChildren.has(type)) fail();
        boundChildren.add(type);
      }
    }
    seen.add(node.key);
  }
}

/** 比较维度的支持项与实际参数枚举严格一致。 */
export function checkProductionAxis(axis: ProductionAxis, job: AnyJobDeclaration): void {
  const parsed = ProductionAxisSchema.parse(axis);
  const properties = jsonSchemaOf(job.params).properties as Record<string, Record<string, unknown>> | undefined;
  const parameter = properties?.[parsed.parameter];
  const options = parameter?.oneOf as { const?: unknown }[] | undefined;
  const values = options?.map((entry) => entry.const) ?? parameter?.enum;
  const declared = new Set(parsed.values.map((entry) => entry.value));
  if (
    !parsed.key.trim() ||
    !parsed.title.trim() ||
    new Set(parsed.values.map((entry) => entry.value)).size !== parsed.values.length ||
    !Array.isArray(values) ||
    values.length !== declared.size ||
    values.some((value) => typeof value !== "string" || !declared.has(value))
  )
    throw Error(`Invalid production axis: ${job.type}/${parsed.key}`);
}
